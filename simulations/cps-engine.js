/**
 * Deterministic, Non-Blocking CPS Simulation Engine
 *
 * Implements the Parking Controller FSM, Gate Controller FSM,
 * CPS Composition & Safety Arbitration, and per-tick Invariant Checks
 * defined in cps/*.md.
 *
 * IMPORTANT:
 * - This is an executable software simulation and invariant-testing model,
 *   NOT formal model checking (e.g., UPPAAL / nuXmv).
 * - All timing constants below are configurable preliminary ASSUMPTIONS
 *   matching cps/timing-model.md.
 */

const CAPACITY = 4;

// Configurable preliminary timing assumptions (milliseconds) from cps/timing-model.md
const DEFAULT_TIMING_ASSUMPTIONS = Object.freeze({
  T_tick: 20,              // [ASSUMPTION] 50 Hz non-blocking loop period
  T_ir_debounce: 100,      // [ASSUMPTION] Entry/Exit IR debounce window
  T_obstacle_react: 50,    // [ASSUMPTION] Max allowed reaction time to obstacle during CLOSING
  T_max_open: 3000,        // [ASSUMPTION] Max OPENING duration before FAULT
  T_max_close: 3000,       // [ASSUMPTION] Max CLOSING duration before FAULT
  T_open_hold: 2000,       // [ASSUMPTION] Dwell in OPEN after gate clear before CLOSING
  T_blocked_dwell: 1500,   // [ASSUMPTION] Wait in BLOCKED after obstacle clears
  T_slot_sample: 100,      // [ASSUMPTION] HC-SR04 per-slot polling interval
  T_slot_debounce: 800,    // [ASSUMPTION] HC-SR04 slot occupancy confirmation window
  T_sensor_stale: 5000,    // [ASSUMPTION] Max time without valid sensor sample before FAULT
  T_boot_settle: 1500,     // [ASSUMPTION] Startup HC-SR04 stabilization window on ESP32 boot
  T_counter_reconcile: 5000, // [ASSUMPTION] Grace window before counter mismatch -> FAULT
  nominalOpenMs: 1000,     // [ASSUMPTION] Simulated physical servo 0->90 deg travel time
  nominalCloseMs: 1000,    // [ASSUMPTION] Simulated physical servo 90->0 deg travel time
});

const PARKING_STATES = Object.freeze({
  EMPTY: 'EMPTY',
  PARTIALLY_OCCUPIED: 'PARTIALLY_OCCUPIED',
  FULL: 'FULL',
  FAULT: 'FAULT',
});

const GATE_STATES = Object.freeze({
  CLOSED: 'CLOSED',
  OPENING: 'OPENING',
  OPEN: 'OPEN',
  CLOSING: 'CLOSING',
  BLOCKED: 'BLOCKED',
  EMERGENCY: 'EMERGENCY',
  FAULT: 'FAULT',
});

function deriveParkingStateFromCount(occupied) {
  if (occupied <= 0) return PARKING_STATES.EMPTY;
  if (occupied >= CAPACITY) return PARKING_STATES.FULL;
  return PARKING_STATES.PARTIALLY_OCCUPIED;
}

class DebouncedFlag {
  constructor(thresholdMs, initial = false) {
    this.thresholdMs = thresholdMs;
    this.stable = initial;
    this.candidate = initial;
    this.elapsedMs = 0;
  }

  update(rawValue, dtMs) {
    const val = Boolean(rawValue);
    if (val === this.stable) {
      this.candidate = val;
      this.elapsedMs = 0;
      return { changed: false, rising: false, falling: false, value: this.stable };
    }
    if (val !== this.candidate) {
      this.candidate = val;
      this.elapsedMs = dtMs;
    } else {
      this.elapsedMs += dtMs;
    }
    if (this.elapsedMs >= this.thresholdMs) {
      const prev = this.stable;
      this.stable = val;
      this.elapsedMs = 0;
      return {
        changed: true,
        rising: !prev && val,
        falling: prev && !val,
        value: this.stable,
      };
    }
    return { changed: false, rising: false, falling: false, value: this.stable };
  }

  forceSet(val) {
    this.stable = Boolean(val);
    this.candidate = this.stable;
    this.elapsedMs = 0;
  }
}

class SmartParkingCpsEngine {
  constructor(options = {}) {
    this.timing = { ...DEFAULT_TIMING_ASSUMPTIONS, ...(options.timing || {}) };
    this.resetEngine(options.initialPlant || {});
  }

  resetEngine(initialPlant = {}) {
    const startSlots = Array.isArray(initialPlant.slots) && initialPlant.slots.length === CAPACITY
      ? initialPlant.slots.map(Boolean)
      : [false, false, false, false];
    const skipBoot = initialPlant.skipBoot !== undefined ? Boolean(initialPlant.skipBoot) : true;

    this.nowMs = 0;
    this.tickCount = 0;
    this.mqttConnected = initialPlant.mqttConnected !== undefined ? Boolean(initialPlant.mqttConnected) : true;
    this.mqttOutbox = [];
    this.pendingMqttSync = false;
    this.alerts = [];
    this.transitions = [];
    this.invariantViolations = [];

    // Parking Controller state
    const initialCount = startSlots.filter(Boolean).length;
    this.parking = {
      capacity: CAPACITY,
      booting: !skipBoot,
      bootElapsedMs: skipBoot ? this.timing.T_boot_settle : 0,
      state: skipBoot ? deriveParkingStateFromCount(initialCount) : PARKING_STATES.EMPTY,
      occupied: skipBoot ? initialCount : 0,
      slotOccupied: skipBoot ? [...startSlots] : [false, false, false, false],
      slotHealthy: [true, true, true, true],
      slotLatchedFault: [false, false, false, false],
      slotStaleMs: [0, 0, 0, 0],
      slotDebouncers: startSlots.map((v) => new DebouncedFlag(this.timing.T_slot_debounce, skipBoot ? v : false)),
      faultLatched: false,
      faultCode: 'NONE',
      mismatchElapsedMs: 0,
      entryAllowed: skipBoot ? initialCount < CAPACITY : false,
    };

    // Gate Controller state
    this.gate = {
      state: GATE_STATES.CLOSED,
      direction: 'NONE',
      angleDeg: 0,
      servoEnabled: true,
      servoHaltedByFault: false,
      obstacleDetected: false,
      obstacleReactTimerMs: 0,
      irEntryDebouncer: new DebouncedFlag(this.timing.T_ir_debounce, false),
      irExitDebouncer: new DebouncedFlag(this.timing.T_ir_debounce, false),
      irEntryLatchedSeen: false,
      irExitLatchedSeen: false,
      stateElapsedMs: 0,
      openClearElapsedMs: 0,
      blockedClearElapsedMs: 0,
      emergencyLatched: false,
      faultLatched: false,
      faultCode: 'NONE',
    };

    // Local hardware output projections
    this.outputs = {
      oledLines: [],
      leds: { ready: true, full: false, fault: false, emergency: false },
      buzzerActive: false,
      buzzerReason: 'NONE',
    };

    // Track previous step snapshot for SP-02/SP-03/SP-04/SP-06/SP-08 checks
    this._prevSnapshot = null;
    this.refreshOutputs();
    this._prevSnapshot = this.getSnapshot();
  }

  recordTransition(controller, fromState, toState, reason) {
    if (fromState === toState) return;
    this.transitions.push({
      tick: this.tickCount,
      timeMs: this.nowMs,
      controller,
      from: fromState,
      to: toState,
      reason,
    });
  }

  emitAlert(severity, code, message) {
    const alert = {
      tick: this.tickCount,
      timeMs: this.nowMs,
      severity,
      code,
      message,
    };
    this.alerts.push(alert);
    this.publishMqtt('parking/alerts', alert, { qos: 1, retain: false });
  }

  publishMqtt(topic, payload, options = { qos: 1, retain: false }) {
    if (!this.mqttConnected) {
      this.pendingMqttSync = true;
      return false;
    }
    this.mqttOutbox.push({
      tick: this.tickCount,
      timeMs: this.nowMs,
      topic,
      payload,
      options,
    });
    return true;
  }

  mapGateStateToMqtt() {
    switch (this.gate.state) {
      case GATE_STATES.BLOCKED:
        return 'HOLD_OBSTRUCTED';
      case GATE_STATES.EMERGENCY:
      case GATE_STATES.FAULT:
        return 'FAULT_SAFE';
      default:
        return this.gate.state;
    }
  }

  mapParkingStateToMqttLot() {
    if (this.parking.state === PARKING_STATES.FAULT) return 'DEGRADED';
    if (this.parking.state === PARKING_STATES.FULL) return 'FULL';
    return 'AVAILABLE';
  }

  computeOccupancyCounts() {
    if (this.parking.booting) {
      return {
        capacity: CAPACITY,
        occupiedCount: 0,
        availableCount: 0,
        faultCount: 0,
        unknownCount: CAPACITY,
      };
    }

    let healthyOccupied = 0;
    let faultCount = 0;
    for (let i = 0; i < CAPACITY; i += 1) {
      if (!this.parking.slotHealthy[i] || this.parking.slotLatchedFault[i]) {
        faultCount += 1;
      } else if (this.parking.slotOccupied[i]) {
        healthyOccupied += 1;
      }
    }

    const unknownCount = 0;
    const occupiedCount = this.parking.faultCode === 'OCCUPANCY_MISMATCH'
      ? Math.min(CAPACITY - faultCount - unknownCount, Math.max(0, this.parking.occupied))
      : healthyOccupied;
    const availableCount = Math.max(0, CAPACITY - occupiedCount - faultCount - unknownCount);

    return {
      capacity: CAPACITY,
      occupiedCount,
      availableCount,
      faultCount,
      unknownCount,
    };
  }

  syncMqttRetainedSnapshot() {
    for (let i = 0; i < CAPACITY; i += 1) {
      const occ = this.parking.slotOccupied[i];
      const healthy = this.parking.slotHealthy[i] && !this.parking.slotLatchedFault[i];
      const status = this.parking.booting ? 'UNKNOWN' : !healthy ? 'FAULT' : occ ? 'OCCUPIED' : 'FREE';
      this.publishMqtt(
        `parking/slots/${i + 1}/state`,
        {
          slotId: i + 1,
          status,
          occupied: status === 'OCCUPIED',
          fault: status === 'FAULT',
          source: 'cps-sim',
        },
        { qos: 1, retain: true }
      );
    }

    const counts = this.computeOccupancyCounts();

    this.publishMqtt(
      'parking/occupancy/state',
      {
        capacity: counts.capacity,
        totalSlots: counts.capacity,
        occupiedCount: counts.occupiedCount,
        availableCount: counts.availableCount,
        faultCount: counts.faultCount,
        unknownCount: counts.unknownCount,
        entryAllowed: this.parking.entryAllowed,
        lotState: this.mapParkingStateToMqttLot(),
        cpsParkingState: this.parking.state,
        source: 'cps-sim',
      },
      { qos: 1, retain: true }
    );

    this.publishMqtt(
      'parking/gate/state',
      {
        state: this.mapGateStateToMqtt(),
        cpsGateState: this.gate.state,
        direction: this.gate.direction,
        barrierPosition: this.gate.angleDeg >= 85 ? 'UP' : this.gate.angleDeg <= 5 ? 'DOWN' : 'MOVING',
        angleDeg: Math.round(this.gate.angleDeg),
        obstructed: this.gate.obstacleDetected,
        entrySensor: this.gate.irEntryDebouncer.stable,
        exitSensor: this.gate.irExitDebouncer.stable,
        source: 'cps-sim',
      },
      { qos: 1, retain: true }
    );

    this.publishMqtt(
      'parking/system/state',
      {
        status: this.mqttConnected ? 'ONLINE' : 'OFFLINE',
        mode: this.gate.state === GATE_STATES.EMERGENCY
          ? 'EMERGENCY'
          : (this.gate.state === GATE_STATES.FAULT || this.parking.state === PARKING_STATES.FAULT)
            ? 'FAULT'
            : 'NORMAL',
        offlineCapable: true,
        emergencyActive: this.gate.emergencyLatched,
        source: 'cps-sim',
      },
      { qos: 1, retain: true }
    );
  }

  /**
   * Advance deterministic simulation by 1 tick (T_tick ms).
   *
   * Supported inputs:
   * - slots: [bool, bool, bool, bool] (raw HC-SR04 occupancy)
   * - slotHealthy: [bool, bool, bool, bool] (optional, default true)
   * - slotReadingValid: [bool, bool, bool, bool] (false increments stale timer)
   * - injectOccupiedCount: number | null (simulates counter mismatch fault)
   * - forceCounterOutOfBounds: 'INC_OVER_FULL' | 'DEC_UNDER_EMPTY' | null
   * - entryIr: bool
   * - exitIr: bool
   * - obstacleDetected: bool
   * - gateSensorsHealthy: bool (default true)
   * - servoJammedOpen: bool (withholds opening completion -> T_max_open)
   * - servoJammedClose: bool (withholds closing completion -> T_max_close)
   * - eStopButton: bool
   * - resetButton: bool
   * - mqttConnected: bool (optional runtime toggle)
   * - dashboardCmd: { kind: 'manual'|'emergency'|'reset', action: string } | null
   */
  tick(inputs = {}) {
    const dt = this.timing.T_tick;
    this.nowMs += dt;
    this.tickCount += 1;

    const prevMqttConnected = this.mqttConnected;
    if (inputs.mqttConnected !== undefined) {
      this.mqttConnected = Boolean(inputs.mqttConnected);
    }
    if (!prevMqttConnected && this.mqttConnected && this.pendingMqttSync) {
      this.pendingMqttSync = false;
      this.syncMqttRetainedSnapshot();
    }

    const prevParkingState = this.parking.state;
    const prevGateState = this.gate.state;

    // 1. Sample & filter physical inputs
    const rawSlots = Array.isArray(inputs.slots) && inputs.slots.length === CAPACITY
      ? inputs.slots
      : this.parking.slotOccupied;
    const rawSlotHealthy = Array.isArray(inputs.slotHealthy) && inputs.slotHealthy.length === CAPACITY
      ? inputs.slotHealthy
      : [true, true, true, true];
    const slotReadingValid = Array.isArray(inputs.slotReadingValid) && inputs.slotReadingValid.length === CAPACITY
      ? inputs.slotReadingValid
      : [true, true, true, true];

    const gateSensorsHealthy = inputs.gateSensorsHealthy !== undefined ? Boolean(inputs.gateSensorsHealthy) : true;
    const obstacleRaw = Boolean(inputs.obstacleDetected);
    this.gate.obstacleDetected = obstacleRaw;

    const entryIrRes = this.gate.irEntryDebouncer.update(Boolean(inputs.entryIr), dt);
    const exitIrRes = this.gate.irExitDebouncer.update(Boolean(inputs.exitIr), dt);

    // 2. Process explicit reset/emergency requests (physical + dashboard advisory)
    const cmd = inputs.dashboardCmd || null;
    const estopAsserted = Boolean(inputs.eStopButton) ||
      (cmd && cmd.kind === 'emergency' && cmd.action === 'ACTIVATE');
    const estopReleased = !inputs.eStopButton &&
      ((cmd && cmd.kind === 'emergency' && cmd.action === 'RELEASE') || Boolean(inputs.releaseEstop));
    const resetRequested = Boolean(inputs.resetButton) ||
      (cmd && cmd.kind === 'reset' && cmd.action === 'RESET_FAULTS');

    // 3. Evaluate Parking Controller FSM
    this.updateParkingController({
      dt,
      rawSlots,
      rawSlotHealthy,
      slotReadingValid,
      injectOccupiedCount: inputs.injectOccupiedCount,
      forceCounterOutOfBounds: inputs.forceCounterOutOfBounds,
      resetRequested,
      estopAsserted,
      gateSensorsHealthy,
      obstacleRaw,
    });

    // 4. Evaluate Gate Controller FSM + Composition Arbitration
    this.updateGateController({
      dt,
      entryIrRes,
      exitIrRes,
      obstacleRaw,
      gateSensorsHealthy,
      servoJammedOpen: Boolean(inputs.servoJammedOpen),
      servoJammedClose: Boolean(inputs.servoJammedClose),
      estopAsserted,
      estopReleased,
      resetRequested,
      cmd,
    });

    // 5. Refresh local outputs (OLED, LEDs, buzzer)
    this.refreshOutputs();

    // 6. Publish retained snapshot on state transitions (non-blocking if offline)
    if (prevParkingState !== this.parking.state || prevGateState !== this.gate.state) {
      this.syncMqttRetainedSnapshot();
    }

    // 7. Verify all CPS safety properties on this tick
    const snapshot = this.getSnapshot();
    this.verifyInvariants(snapshot, {
      prevSnapshot: this._prevSnapshot,
      inputs,
      cmd,
      resetRequested,
    });
    this._prevSnapshot = snapshot;

    return snapshot;
  }

  updateParkingController(ctx) {
    const {
      dt,
      rawSlots,
      rawSlotHealthy,
      slotReadingValid,
      injectOccupiedCount,
      forceCounterOutOfBounds,
      resetRequested,
      estopAsserted,
      gateSensorsHealthy,
      obstacleRaw,
    } = ctx;

    const p = this.parking;

    // Update slot health & stale timers
    let anySlotFault = false;
    let faultCodeFound = 'NONE';
    for (let i = 0; i < CAPACITY; i += 1) {
      if (!slotReadingValid[i]) {
        p.slotStaleMs[i] += dt;
      } else {
        p.slotStaleMs[i] = 0;
      }

      const staleFault = p.slotStaleMs[i] >= this.timing.T_sensor_stale;
      const explicitFault = !rawSlotHealthy[i];
      p.slotHealthy[i] = !(staleFault || explicitFault);

      if (!p.slotHealthy[i]) {
        anySlotFault = true;
        p.slotLatchedFault[i] = true;
        faultCodeFound = staleFault ? 'SLOT_SENSOR_STALE' : 'SLOT_SENSOR_INVALID';
      }
    }

    // Boot settling phase (ESP32 restart while cars may be present)
    if (p.booting) {
      for (let i = 0; i < CAPACITY; i += 1) {
        if (p.slotHealthy[i]) {
          p.slotDebouncers[i].update(rawSlots[i], dt);
        }
      }
      p.bootElapsedMs += dt;
      if (p.bootElapsedMs < this.timing.T_boot_settle) {
        p.entryAllowed = false;
        return;
      }

      // EV_BOOT_SYNC completes
      p.booting = false;
      for (let i = 0; i < CAPACITY; i += 1) {
        p.slotOccupied[i] = p.slotDebouncers[i].stable;
      }
      const bootSum = p.slotOccupied.filter(Boolean).length;
      if (anySlotFault) {
        const prev = p.state;
        p.state = PARKING_STATES.FAULT;
        p.faultLatched = true;
        p.faultCode = faultCodeFound;
        p.entryAllowed = false;
        this.recordTransition('ParkingController', prev, p.state, `EV_BOOT_SYNC:${faultCodeFound}`);
        this.emitAlert('CRITICAL', faultCodeFound, `Boot sensor fault detected (${faultCodeFound}).`);
      } else {
        const prev = p.state;
        p.occupied = bootSum;
        p.state = deriveParkingStateFromCount(bootSum);
        p.entryAllowed = p.occupied < CAPACITY;
        this.recordTransition('ParkingController', prev, p.state, `EV_BOOT_SYNC(occupied=${bootSum})`);
        this.emitAlert('INFO', 'BOOT_SYNC_OK', `Boot scan settled with occupied=${bootSum}/${CAPACITY}.`);
      }
      return;
    }

    // Check explicit sensor fault
    if (anySlotFault && p.state !== PARKING_STATES.FAULT) {
      const prev = p.state;
      p.state = PARKING_STATES.FAULT;
      p.faultLatched = true;
      p.faultCode = faultCodeFound;
      p.entryAllowed = false;
      this.recordTransition('ParkingController', prev, p.state, `EV_SENSOR_FAULT:${faultCodeFound}`);
      this.emitAlert('CRITICAL', faultCodeFound, `Parking entered FAULT (${faultCodeFound}).`);
      return;
    }

    // Normal slot debouncing when healthy
    if (!anySlotFault) {
      for (let i = 0; i < CAPACITY; i += 1) {
        const res = p.slotDebouncers[i].update(rawSlots[i], dt);
        if (res.changed && p.state !== PARKING_STATES.FAULT) {
          p.slotOccupied[i] = res.value;
          if (res.rising) {
            if (p.occupied >= CAPACITY) {
              const prev = p.state;
              p.state = PARKING_STATES.FAULT;
              p.faultLatched = true;
              p.faultCode = 'OCCUPANCY_MISMATCH';
              p.entryAllowed = false;
              this.recordTransition('ParkingController', prev, p.state, 'EV_COUNTER_MISMATCH(overflow_attempt)');
              this.emitAlert('CRITICAL', 'OCCUPANCY_MISMATCH', 'Overflow attempt above capacity; latched FAULT.');
              return;
            }
            p.occupied += 1;
          } else if (res.falling) {
            if (p.occupied <= 0) {
              const prev = p.state;
              p.state = PARKING_STATES.FAULT;
              p.faultLatched = true;
              p.faultCode = 'OCCUPANCY_MISMATCH';
              p.entryAllowed = false;
              this.recordTransition('ParkingController', prev, p.state, 'EV_COUNTER_MISMATCH(underflow_attempt)');
              this.emitAlert('CRITICAL', 'OCCUPANCY_MISMATCH', 'Underflow attempt below zero; latched FAULT.');
              return;
            }
            p.occupied -= 1;
          }
          const prev = p.state;
          p.state = deriveParkingStateFromCount(p.occupied);
          p.entryAllowed = p.occupied < CAPACITY;
          this.recordTransition(
            'ParkingController',
            prev,
            p.state,
            res.rising ? `EV_SLOT_OCCUPIED(${i + 1})` : `EV_SLOT_VACATED(${i + 1})`
          );
        } else if (res.changed && p.state === PARKING_STATES.FAULT) {
          // Track raw sensor recovery silently while staying latched in FAULT
          p.slotOccupied[i] = res.value;
        }
      }
    }

    // Simulated counter corruption / out-of-bounds test injection
    if (forceCounterOutOfBounds === 'INC_OVER_FULL' || forceCounterOutOfBounds === 'DEC_UNDER_EMPTY') {
      const prev = p.state;
      p.occupied = Math.max(0, Math.min(CAPACITY, p.occupied));
      p.state = PARKING_STATES.FAULT;
      p.faultLatched = true;
      p.faultCode = 'OCCUPANCY_MISMATCH';
      p.entryAllowed = false;
      this.recordTransition('ParkingController', prev, p.state, `EV_COUNTER_MISMATCH(${forceCounterOutOfBounds})`);
      this.emitAlert('CRITICAL', 'OCCUPANCY_MISMATCH', `Out-of-bounds counter event ${forceCounterOutOfBounds} clamped.`);
      return;
    }

    if (typeof injectOccupiedCount === 'number') {
      // Clamp stored counter to valid bounds and detect mismatch vs debounced sensors
      p.occupied = Math.max(0, Math.min(CAPACITY, injectOccupiedCount));
    }

    const sensorSum = p.slotOccupied.filter(Boolean).length;
    if (p.occupied !== sensorSum && p.state !== PARKING_STATES.FAULT) {
      p.mismatchElapsedMs += dt;
      if (p.mismatchElapsedMs >= this.timing.T_counter_reconcile) {
        const prev = p.state;
        p.state = PARKING_STATES.FAULT;
        p.faultLatched = true;
        p.faultCode = 'OCCUPANCY_MISMATCH';
        p.entryAllowed = false;
        this.recordTransition('ParkingController', prev, p.state, 'EV_COUNTER_MISMATCH(reconcile_timeout)');
        this.emitAlert(
          'CRITICAL',
          'OCCUPANCY_MISMATCH',
          `Occupied counter (${p.occupied}) disagrees with sensor sum (${sensorSum}).`
        );
        return;
      }
    } else {
      p.mismatchElapsedMs = 0;
    }

    // Latched FAULT reset handling
    if (p.state === PARKING_STATES.FAULT) {
      p.entryAllowed = false;
      if (resetRequested) {
        const gateNotMoving =
          this.gate.state !== GATE_STATES.OPENING && this.gate.state !== GATE_STATES.CLOSING;
        const resetSafe =
          !anySlotFault &&
          gateSensorsHealthy &&
          !estopAsserted &&
          !this.gate.emergencyLatched &&
          !obstacleRaw &&
          gateNotMoving;

        if (resetSafe) {
          const prev = p.state;
          for (let i = 0; i < CAPACITY; i += 1) {
            p.slotOccupied[i] = p.slotDebouncers[i].stable;
          }
          p.occupied = p.slotOccupied.filter(Boolean).length;
          p.slotLatchedFault = [false, false, false, false];
          p.faultLatched = false;
          p.faultCode = 'NONE';
          p.mismatchElapsedMs = 0;
          p.state = deriveParkingStateFromCount(p.occupied);
          p.entryAllowed = p.occupied < CAPACITY;
          this.recordTransition('ParkingController', prev, p.state, `EV_RESET_CMD(reconciled=${p.occupied})`);
          this.emitAlert('INFO', 'PARKING_FAULT_RESET', `Parking fault reset; reconciled occupied=${p.occupied}.`);
        } else {
          this.emitAlert('WARNING', 'RESET_REJECTED', 'Parking fault reset rejected: safe preconditions not met.');
        }
      }
    } else {
      p.entryAllowed = !p.booting && !p.faultLatched && p.occupied < CAPACITY;
    }
  }

  updateGateController(ctx) {
    const {
      dt,
      entryIrRes,
      exitIrRes,
      obstacleRaw,
      gateSensorsHealthy,
      servoJammedOpen,
      servoJammedClose,
      estopAsserted,
      estopReleased,
      resetRequested,
      cmd,
    } = ctx;

    const g = this.gate;
    const p = this.parking;

    // Priority 1: Emergency Stop immediately disables gate motion
    if (estopAsserted) {
      const prev = g.state;
      g.emergencyLatched = true;
      g.servoEnabled = false;
      if (prev !== GATE_STATES.EMERGENCY) {
        g.state = GATE_STATES.EMERGENCY;
        g.stateElapsedMs = 0;
        this.recordTransition('GateController', prev, g.state, 'EV_ESTOP_ASSERTED');
        this.emitAlert('CRITICAL', 'EMERGENCY_ACTIVE', 'Emergency Stop asserted; servo motion disabled.');
      }
      if (cmd && cmd.kind === 'manual') {
        this.emitAlert('WARNING', 'MANUAL_DENIED_EMERGENCY', `Manual ${cmd.action} blocked during EMERGENCY.`);
      }
      return;
    }

    if (g.state === GATE_STATES.EMERGENCY) {
      g.servoEnabled = false;
      if (cmd && cmd.kind === 'manual') {
        this.emitAlert('WARNING', 'MANUAL_DENIED_EMERGENCY', `Manual ${cmd.action} blocked during EMERGENCY.`);
      }
      if (estopReleased && !g.faultLatched && !p.faultLatched && gateSensorsHealthy && !obstacleRaw) {
        const prev = g.state;
        g.emergencyLatched = false;
        g.servoEnabled = true;
        g.angleDeg = 0;
        g.direction = 'NONE';
        g.state = GATE_STATES.CLOSED;
        g.stateElapsedMs = 0;
        this.recordTransition('GateController', prev, g.state, 'EV_ESTOP_RELEASED');
        this.emitAlert('INFO', 'EMERGENCY_RELEASED', 'Emergency released safely; gate returned to CLOSED.');
      } else if (estopReleased && (g.faultLatched || p.faultLatched)) {
        const prev = g.state;
        g.emergencyLatched = false;
        g.state = GATE_STATES.FAULT;
        this.recordTransition('GateController', prev, g.state, 'EV_ESTOP_RELEASED_TO_FAULT');
      }
      return;
    }

    // Priority 2: Critical Fault Interlock (gate sensor fault or Parking FAULT)
    if ((!gateSensorsHealthy || p.faultLatched) && g.state !== GATE_STATES.FAULT) {
      const prev = g.state;
      g.faultLatched = true;
      g.faultCode = !gateSensorsHealthy ? 'GATE_IR_FAULT' : 'PARKING_FAULT_INTERLOCK';
      g.servoEnabled = false;
      g.servoHaltedByFault = true;
      g.state = GATE_STATES.FAULT;
      g.stateElapsedMs = 0;
      this.recordTransition('GateController', prev, g.state, `EV_CRITICAL_FAULT:${g.faultCode}`);
      this.emitAlert('CRITICAL', g.faultCode, `Gate entered FAULT (${g.faultCode}); motion disabled.`);
      return;
    }

    // Handle FAULT state (latched until explicit safe reset)
    if (g.state === GATE_STATES.FAULT) {
      g.servoEnabled = false;
      if (cmd && cmd.kind === 'manual') {
        this.emitAlert('WARNING', 'MANUAL_DENIED_FAULT', `Manual ${cmd.action} rejected while Gate is in FAULT.`);
      }
      if (resetRequested) {
        const resetSafe = gateSensorsHealthy && !p.faultLatched && !g.emergencyLatched && !obstacleRaw;
        if (resetSafe) {
          const prev = g.state;
          g.faultLatched = false;
          g.faultCode = 'NONE';
          g.servoHaltedByFault = false;
          g.servoEnabled = true;
          g.angleDeg = 0;
          g.direction = 'NONE';
          g.state = GATE_STATES.CLOSED;
          g.stateElapsedMs = 0;
          this.recordTransition('GateController', prev, g.state, 'EV_RESET_CMD');
          this.emitAlert('INFO', 'GATE_FAULT_RESET', 'Gate fault reset; returned safely to CLOSED.');
        } else {
          this.emitAlert('WARNING', 'RESET_REJECTED', 'Gate fault reset rejected: unsafe conditions remain.');
        }
      }
      return;
    }

    g.stateElapsedMs += dt;
    const manualOpen = cmd && cmd.kind === 'manual' && cmd.action === 'OPEN';
    const manualClose = cmd && cmd.kind === 'manual' && cmd.action === 'CLOSE';

    switch (g.state) {
      case GATE_STATES.CLOSED: {
        g.angleDeg = 0;
        g.servoEnabled = true;
        if (entryIrRes.rising) {
          if (p.entryAllowed && !obstacleRaw) {
            g.direction = 'ENTRY';
            g.state = GATE_STATES.OPENING;
            g.stateElapsedMs = 0;
            this.recordTransition('GateController', GATE_STATES.CLOSED, GATE_STATES.OPENING, 'EV_ENTRY_REQ');
            this.emitAlert('INFO', 'ENTRY_GRANTED', 'Entry approved; gate OPENING.');
          } else {
            this.emitAlert('WARNING', 'LOT_FULL_DENIED', 'Entry denied: parking lot FULL or entry blocked.');
          }
        } else if (exitIrRes.rising) {
          if (!obstacleRaw) {
            g.direction = 'EXIT';
            g.state = GATE_STATES.OPENING;
            g.stateElapsedMs = 0;
            this.recordTransition('GateController', GATE_STATES.CLOSED, GATE_STATES.OPENING, 'EV_EXIT_REQ');
            this.emitAlert('INFO', 'EXIT_GRANTED', 'Exit approved; gate OPENING.');
          }
        } else if (manualOpen) {
          if (p.entryAllowed && !obstacleRaw) {
            g.direction = 'MANUAL';
            g.state = GATE_STATES.OPENING;
            g.stateElapsedMs = 0;
            this.recordTransition('GateController', GATE_STATES.CLOSED, GATE_STATES.OPENING, 'EV_MANUAL_OPEN_REQ');
            this.emitAlert('INFO', 'MANUAL_OPEN', 'Manual open request approved; gate OPENING.');
          } else {
            this.emitAlert('WARNING', 'MANUAL_DENIED_SAFETY', 'Manual OPEN rejected by local capacity/safety guard.');
          }
        }
        break;
      }

      case GATE_STATES.OPENING: {
        g.servoEnabled = true;
        if (g.stateElapsedMs >= this.timing.T_max_open) {
          g.faultLatched = true;
          g.faultCode = 'GATE_OPEN_TIMEOUT';
          g.servoEnabled = false;
          g.servoHaltedByFault = true;
          g.state = GATE_STATES.FAULT;
          g.stateElapsedMs = 0;
          this.recordTransition('GateController', GATE_STATES.OPENING, GATE_STATES.FAULT, 'EV_OPEN_TIMEOUT');
          this.emitAlert('CRITICAL', 'GATE_OPEN_TIMEOUT', `Gate opening exceeded T_max_open (${this.timing.T_max_open} ms).`);
          break;
        }
        if (!servoJammedOpen) {
          const stepDeg = (90 * dt) / this.timing.nominalOpenMs;
          g.angleDeg = Math.min(90, g.angleDeg + stepDeg);
          if (g.angleDeg >= 90) {
            g.angleDeg = 90;
            g.state = GATE_STATES.OPEN;
            g.stateElapsedMs = 0;
            g.openClearElapsedMs = 0;
            this.recordTransition('GateController', GATE_STATES.OPENING, GATE_STATES.OPEN, 'EV_OPEN_DONE');
          }
        }
        break;
      }

      case GATE_STATES.OPEN: {
        g.angleDeg = 90;
        g.servoEnabled = true;
        const zoneOccupied = obstacleRaw || g.irEntryDebouncer.stable || g.irExitDebouncer.stable;
        if (zoneOccupied) {
          g.openClearElapsedMs = 0;
          if (manualClose) {
            g.state = GATE_STATES.BLOCKED;
            g.stateElapsedMs = 0;
            g.blockedClearElapsedMs = 0;
            this.recordTransition('GateController', GATE_STATES.OPEN, GATE_STATES.BLOCKED, 'EV_MANUAL_CLOSE_OBSTRUCTED');
            this.emitAlert('WARNING', 'ANTI_CRUSH_HOLD', 'Manual close blocked: obstacle/vehicle in gate zone.');
          }
        } else {
          g.openClearElapsedMs += dt;
          if (manualClose || g.openClearElapsedMs >= this.timing.T_open_hold) {
            g.state = GATE_STATES.CLOSING;
            g.stateElapsedMs = 0;
            this.recordTransition(
              'GateController',
              GATE_STATES.OPEN,
              GATE_STATES.CLOSING,
              manualClose ? 'EV_MANUAL_CLOSE_REQ' : 'EV_CLOSE_TRIGGER'
            );
          }
        }
        break;
      }

      case GATE_STATES.CLOSING: {
        g.servoEnabled = true;
        // Priority 3: Anti-crush immediate reaction within T_obstacle_react (1 tick = 20ms <= 50ms)
        if (obstacleRaw) {
          g.obstacleReactTimerMs = dt;
          g.state = GATE_STATES.BLOCKED;
          g.stateElapsedMs = 0;
          g.blockedClearElapsedMs = 0;
          this.recordTransition('GateController', GATE_STATES.CLOSING, GATE_STATES.BLOCKED, 'EV_OBSTACLE_DETECTED');
          this.emitAlert('WARNING', 'ANTI_CRUSH_BLOCK', `Obstacle during closing halted barrier in ${dt} ms.`);
          break;
        }
        if (g.stateElapsedMs >= this.timing.T_max_close) {
          g.faultLatched = true;
          g.faultCode = 'GATE_CLOSE_TIMEOUT';
          g.servoEnabled = false;
          g.servoHaltedByFault = true;
          g.state = GATE_STATES.FAULT;
          g.stateElapsedMs = 0;
          this.recordTransition('GateController', GATE_STATES.CLOSING, GATE_STATES.FAULT, 'EV_CLOSE_TIMEOUT');
          this.emitAlert('CRITICAL', 'GATE_CLOSE_TIMEOUT', `Gate closing exceeded T_max_close (${this.timing.T_max_close} ms).`);
          break;
        }
        if (!servoJammedClose) {
          const stepDeg = (90 * dt) / this.timing.nominalCloseMs;
          g.angleDeg = Math.max(0, g.angleDeg - stepDeg);
          if (g.angleDeg <= 0) {
            g.angleDeg = 0;
            g.direction = 'NONE';
            g.state = GATE_STATES.CLOSED;
            g.stateElapsedMs = 0;
            this.recordTransition('GateController', GATE_STATES.CLOSING, GATE_STATES.CLOSED, 'EV_CLOSE_DONE');
          }
        }
        break;
      }

      case GATE_STATES.BLOCKED: {
        // Reopen safely to 90 deg while holding/blocked
        g.servoEnabled = true;
        if (g.angleDeg < 90) {
          const stepDeg = (90 * dt) / this.timing.nominalOpenMs;
          g.angleDeg = Math.min(90, g.angleDeg + stepDeg);
        }
        if (obstacleRaw || g.irEntryDebouncer.stable || g.irExitDebouncer.stable) {
          g.blockedClearElapsedMs = 0;
        } else {
          g.blockedClearElapsedMs += dt;
          if (g.blockedClearElapsedMs >= this.timing.T_blocked_dwell && g.angleDeg >= 90) {
            g.state = GATE_STATES.OPEN;
            g.stateElapsedMs = 0;
            g.openClearElapsedMs = this.timing.T_open_hold; // Ready to initiate safe close on next cycle
            this.recordTransition('GateController', GATE_STATES.BLOCKED, GATE_STATES.OPEN, 'EV_OBSTACLE_CLEARED');
          }
        }
        break;
      }

      default:
        break;
    }
  }

  refreshOutputs() {
    const isEmergency = this.gate.state === GATE_STATES.EMERGENCY;
    const isFault = this.gate.state === GATE_STATES.FAULT || this.parking.state === PARKING_STATES.FAULT;
    const isFull = this.parking.state === PARKING_STATES.FULL;
    const isBlocked = this.gate.state === GATE_STATES.BLOCKED;

    this.outputs = {
      oledLines: [
        `SLOTS: ${CAPACITY - this.parking.occupied}/${CAPACITY} FREE`,
        `LOT: ${this.parking.state}`,
        `GATE: ${this.gate.state}`,
        `NET: ${this.mqttConnected ? 'MQTT OK' : 'OFFLINE'}`,
      ],
      leds: {
        ready: !isEmergency && !isFault && !isFull,
        full: isFull && !isEmergency && !isFault,
        fault: isFault,
        emergency: isEmergency,
      },
      buzzerActive: isEmergency || isFault || isBlocked,
      buzzerReason: isEmergency ? 'EMERGENCY' : isFault ? 'FAULT' : isBlocked ? 'BLOCKED' : 'NONE',
    };
  }

  verifyInvariants(snap, ctx) {
    const violations = [];
    const { prevSnapshot } = ctx;

    // SP-01: No entry granted when occupied == capacity (while exit remains permitted)
    if (
      prevSnapshot &&
      prevSnapshot.parking.occupied === CAPACITY &&
      prevSnapshot.gate.state === GATE_STATES.CLOSED &&
      snap.gate.state === GATE_STATES.OPENING &&
      snap.gate.direction === 'ENTRY'
    ) {
      violations.push('SP-01: Gate entered OPENING for ENTRY while occupied == capacity');
    }

    // SP-02: Gate never enters or remains CLOSING / reaches CLOSED while obstacle_detected is true
    if (snap.gate.obstacleDetected && (snap.gate.state === GATE_STATES.CLOSING || (prevSnapshot && prevSnapshot.gate.state === GATE_STATES.CLOSING && snap.gate.state === GATE_STATES.CLOSED))) {
      violations.push('SP-02: Gate in CLOSING or reached CLOSED while obstacle_detected is true');
    }

    // SP-03: No gate motion during EMERGENCY
    if (snap.gate.state === GATE_STATES.EMERGENCY && snap.gate.servoEnabled) {
      violations.push('SP-03: Servo remained enabled during EMERGENCY');
    }
    if (
      prevSnapshot &&
      prevSnapshot.gate.state === GATE_STATES.EMERGENCY &&
      snap.gate.state === GATE_STATES.EMERGENCY &&
      prevSnapshot.gate.angleDeg !== snap.gate.angleDeg
    ) {
      violations.push('SP-03: Gate angle changed during EMERGENCY');
    }

    // SP-04: Critical FAULT never causes automatic gate opening
    if (
      prevSnapshot &&
      (prevSnapshot.gate.state === GATE_STATES.FAULT || prevSnapshot.parking.state === PARKING_STATES.FAULT) &&
      snap.gate.state === GATE_STATES.OPENING
    ) {
      violations.push('SP-04: Gate automatically transitioned to OPENING from/during FAULT');
    }

    // SP-08: 0 <= occupied <= capacity and partition conservation
    if (snap.parking.occupied < 0 || snap.parking.occupied > CAPACITY || Number.isNaN(snap.parking.occupied)) {
      violations.push(`SP-08: occupied (${snap.parking.occupied}) out of bounds [0, ${CAPACITY}]`);
    }
    const partitionSum =
      snap.parking.occupiedCount +
      snap.parking.available +
      snap.parking.faultCount +
      snap.parking.unknownCount;
    if (partitionSum !== CAPACITY) {
      violations.push(`SP-08: occupancy partition sum (${partitionSum}) != capacity (${CAPACITY})`);
    }

    if (violations.length > 0) {
      for (const v of violations) {
        this.invariantViolations.push({ tick: this.tickCount, timeMs: this.nowMs, detail: v });
      }
    }
  }

  getSnapshot() {
    const counts = this.computeOccupancyCounts();
    return {
      tick: this.tickCount,
      timeMs: this.nowMs,
      mqttConnected: this.mqttConnected,
      parking: {
        booting: this.parking.booting,
        state: this.parking.state,
        occupied: this.parking.occupied,
        occupiedCount: counts.occupiedCount,
        available: counts.availableCount,
        faultCount: counts.faultCount,
        unknownCount: counts.unknownCount,
        capacity: counts.capacity,
        slotOccupied: [...this.parking.slotOccupied],
        slotHealthy: [...this.parking.slotHealthy],
        faultLatched: this.parking.faultLatched,
        faultCode: this.parking.faultCode,
        entryAllowed: this.parking.entryAllowed,
      },
      gate: {
        state: this.gate.state,
        direction: this.gate.direction,
        angleDeg: Number(this.gate.angleDeg.toFixed(2)),
        servoEnabled: this.gate.servoEnabled,
        obstacleDetected: this.gate.obstacleDetected,
        emergencyLatched: this.gate.emergencyLatched,
        faultLatched: this.gate.faultLatched,
        faultCode: this.gate.faultCode,
      },
      outputs: JSON.parse(JSON.stringify(this.outputs)),
    };
  }
}

module.exports = {
  CAPACITY,
  DEFAULT_TIMING_ASSUMPTIONS,
  PARKING_STATES,
  GATE_STATES,
  SmartParkingCpsEngine,
};
