const path = require('path');
const {
  SmartParkingCpsEngine,
  PARKING_STATES,
  GATE_STATES,
} = require('./cps-engine');

function loadMqtt() {
  try {
    return require('mqtt');
  } catch (_err) {
    return require(path.resolve(__dirname, '../dashboard/node_modules/mqtt'));
  }
}

const mqtt = loadMqtt();

const BROKER_URL = process.env.MQTT_URL || 'mqtt://127.0.0.1:1883';
const CONTROL_TOPICS = [
  'parking/control/manual',
  'parking/control/emergency',
  'parking/control/reset',
];

function parseCliArgs(argv) {
  const args = argv.slice(2);
  const help = args.includes('--help') || args.includes('-h') || args.includes('--list');
  const runOnce = args.includes('--once');
  const withExit = args.includes('--with-exit');
  const stepIdx = args.indexOf('--step-ms');
  const stepMs = stepIdx !== -1 && args[stepIdx + 1] ? Math.max(10, Number(args[stepIdx + 1])) : 350;
  const scenIdx = args.indexOf('--scenario');
  const scenario = scenIdx !== -1 && args[scenIdx + 1] ? args[scenIdx + 1] : 'default';
  return { help, runOnce, withExit, stepMs, scenario };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const nowIso = () => new Date().toISOString();

const ALERT_CODE_MAP = {
  LOT_FULL_DENIED: 'ENTRY_DENIED_FULL',
  MANUAL_DENIED_FAULT: 'MANUAL_DENIED_FAULT',
  MANUAL_DENIED_EMERGENCY: 'MANUAL_DENIED_EMERGENCY',
  ANTI_CRUSH_BLOCK: 'GATE_BLOCKED_OBSTACLE',
  ANTI_CRUSH_HOLD: 'GATE_BLOCKED_OBSTACLE',
  GATE_OPEN_TIMEOUT: 'GATE_TIMEOUT',
  GATE_CLOSE_TIMEOUT: 'GATE_TIMEOUT',
  SLOT_SENSOR_STALE: 'SENSOR_FAULT',
  SLOT_SENSOR_INVALID: 'SENSOR_FAULT',
  GATE_IR_FAULT: 'SENSOR_FAULT',
};

const VALID_SCENARIOS = [
  'default',
  'baseline-2-occupied',
  'normal-entry',
  'normal-exit',
  'parking-full',
  'obstacle-closing',
  'emergency-stop',
  'gate-timeout',
  'sensor-fault',
  'mqtt-disconnect',
  'fault-recovery',
];

class IntegratedCpsMqttSimulator {
  constructor(cli = {}) {
    this.cli = {
      runOnce: Boolean(cli.runOnce),
      withExit: Boolean(cli.withExit),
      stepMs: cli.stepMs || 350,
      scenario: cli.scenario || 'default',
    };
    this.startedAt = Date.now();
    this.cycle = 0;
    this.client = null;
    this.engine = new SmartParkingCpsEngine();
    this.outboxCursor = 0;
    this.lastInputs = {
      slots: [false, false, false, false],
      slotHealthy: [true, true, true, true],
      slotReadingValid: [true, true, true, true],
      gateSensorsHealthy: true,
      obstacleDetected: false,
      eStopButton: false,
    };
  }

  normalizeAlertPayload(alert) {
    let code = ALERT_CODE_MAP[alert.code] || alert.code;
    if (alert.code === 'MANUAL_DENIED_SAFETY' && this.engine.parking.state === PARKING_STATES.FULL) {
      code = 'ENTRY_DENIED_FULL';
    } else if (alert.code === 'PARKING_FAULT_INTERLOCK') {
      const pCode = this.engine.parking.faultCode;
      code = ALERT_CODE_MAP[pCode] || 'SENSOR_FAULT';
    }
    return {
      id: `alt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      severity: alert.severity,
      code,
      message: alert.message,
      source: 'simulator',
      timestamp: nowIso(),
    };
  }

  normalizeOutboxMessage(item) {
    const ts = nowIso();
    if (item.topic === 'parking/alerts') {
      return {
        topic: item.topic,
        payload: this.normalizeAlertPayload(item.payload),
        options: item.options,
      };
    }

    if (item.topic === 'parking/system/state') {
      return {
        topic: item.topic,
        payload: {
          ...item.payload,
          mode: this.engine.gate.state === GATE_STATES.EMERGENCY
            ? 'EMERGENCY'
            : (this.engine.gate.state === GATE_STATES.FAULT || this.engine.parking.state === PARKING_STATES.FAULT)
              ? 'FAULT'
              : 'SIMULATION',
          uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
          source: 'simulator',
          timestamp: ts,
        },
        options: item.options,
      };
    }

    if (
      item.topic === 'parking/occupancy/state' &&
      this.cli.scenario === 'baseline-2-occupied' &&
      item.payload.cpsParkingState === PARKING_STATES.PARTIALLY_OCCUPIED
    ) {
      return {
        topic: item.topic,
        payload: {
          ...item.payload,
          lotState: 'PARTIALLY_OCCUPIED',
          source: 'simulator',
          timestamp: ts,
        },
        options: item.options,
      };
    }

    return {
      topic: item.topic,
      payload: {
        ...item.payload,
        source: 'simulator',
        timestamp: ts,
      },
      options: item.options,
    };
  }

  publishRaw(topic, payloadObj, options = { qos: 1, retain: false }) {
    if (!this.client || !this.client.connected) {
      return Promise.resolve(false);
    }
    return new Promise((resolve, reject) => {
      const body = JSON.stringify(payloadObj);
      this.client.publish(topic, body, options, (err) => {
        if (err) return reject(err);
        console.log(`[sim -> mqtt] ${topic}: ${body}`);
        resolve(true);
      });
    });
  }

  async flushEngineOutbox() {
    while (this.outboxCursor < this.engine.mqttOutbox.length) {
      const item = this.engine.mqttOutbox[this.outboxCursor];
      this.outboxCursor += 1;
      const msg = this.normalizeOutboxMessage(item);
      await this.publishRaw(msg.topic, msg.payload, msg.options);
    }
  }

  async publishTelemetry(eventName) {
    this.cycle += 1;
    const snap = this.engine.getSnapshot();
    await this.publishRaw(
      'parking/telemetry',
      {
        cycle: this.cycle,
        event: eventName,
        capacity: snap.parking.capacity,
        occupiedCount: snap.parking.occupiedCount,
        availableCount: snap.parking.available,
        faultCount: snap.parking.faultCount,
        unknownCount: snap.parking.unknownCount,
        entryAllowed: snap.parking.entryAllowed,
        gateState: this.engine.mapGateStateToMqtt(),
        cpsGateState: snap.gate.state,
        cpsParkingState: snap.parking.state,
        rssiDbm: null,
        freeHeapBytes: null,
        source: 'simulator',
        timestamp: nowIso(),
      },
      { qos: 0, retain: false }
    );
  }

  async runEngineMs(totalMs, inputBuilder, pauseOnTransitions = false) {
    const dt = this.engine.timing.T_tick;
    const steps = Math.max(1, Math.ceil(totalMs / dt));
    for (let i = 0; i < steps; i += 1) {
      const prevGate = this.engine.gate.state;
      const prevPark = this.engine.parking.state;
      const inputs = typeof inputBuilder === 'function' ? inputBuilder(i) : (inputBuilder || {});
      this.lastInputs = {
        ...this.lastInputs,
        ...inputs,
        slots: inputs.slots ? [...inputs.slots] : [...this.lastInputs.slots],
        slotHealthy: inputs.slotHealthy ? [...inputs.slotHealthy] : [...this.lastInputs.slotHealthy],
        slotReadingValid: inputs.slotReadingValid ? [...inputs.slotReadingValid] : [...this.lastInputs.slotReadingValid],
      };
      this.engine.tick({ ...this.lastInputs, ...inputs });
      await this.flushEngineOutbox();
      if (
        pauseOnTransitions &&
        this.cli.stepMs > 0 &&
        (prevGate !== this.engine.gate.state || prevPark !== this.engine.parking.state)
      ) {
        await sleep(this.cli.stepMs);
      }
    }
  }

  async resetAndPublishInitial(initialPlant = {}) {
    this.engine.resetEngine(initialPlant);
    this.outboxCursor = 0;
    this.lastInputs = {
      slots: initialPlant.slots ? [...initialPlant.slots] : [false, false, false, false],
      slotHealthy: [true, true, true, true],
      slotReadingValid: [true, true, true, true],
      gateSensorsHealthy: true,
      obstacleDetected: false,
      eStopButton: false,
    };
    this.engine.syncMqttRetainedSnapshot();
    this.engine.emitAlert('INFO', 'SIMULATOR_READY', 'CPS-backed simulator initialized 4 parking slots and gate CLOSED.');
    await this.flushEngineOutbox();
    await this.publishTelemetry('SIMULATOR_INITIALIZED');
  }

  async runBaseline2Occupied() {
    console.log('\n--- [CPS Scenario] Baseline 2 Occupied (50% Presentation State) ---');
    this.engine.resetEngine({ slots: [true, true, false, false] });
    this.outboxCursor = 0;
    this.lastInputs = {
      slots: [true, true, false, false],
      slotHealthy: [true, true, true, true],
      slotReadingValid: [true, true, true, true],
      gateSensorsHealthy: true,
      obstacleDetected: false,
      eStopButton: false,
    };
    this.engine.syncMqttRetainedSnapshot();
    this.engine.emitAlert(
      'INFO',
      'BASELINE_2_OCCUPIED_READY',
      'Baseline presentation state: 2 occupied (Slots 1-2), 2 available (Slots 3-4), gate CLOSED.'
    );
    await this.flushEngineOutbox();
    await this.publishTelemetry('BASELINE_2_OCCUPIED');
  }

  async runNormalEntry() {
    console.log('\n--- [CPS Scenario] Normal Vehicle Entry (Slot 1) ---');
    await this.runEngineMs(140, { entryIr: true }, true);
    await this.runEngineMs(1100, { entryIr: false }, true);
    await this.runEngineMs(900, { slots: [true, false, false, false], entryIr: false }, true);
    await this.runEngineMs(3200, { slots: [true, false, false, false] }, true);
    await this.publishRaw('parking/alerts', {
      id: `alt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      severity: 'INFO',
      code: 'ENTRY_COMPLETED',
      message: 'Vehicle parked in Slot 1; gate returned safely to CLOSED.',
      source: 'simulator',
      timestamp: nowIso(),
    });
    await this.publishTelemetry('VEHICLE_ENTRY_COMPLETED');
  }

  async runNormalExit() {
    console.log('\n--- [CPS Scenario] Normal Vehicle Exit (Slot 1) ---');
    await this.runEngineMs(140, { exitIr: true }, true);
    await this.runEngineMs(1100, { exitIr: false }, true);
    await this.runEngineMs(900, { slots: [false, false, false, false], exitIr: false }, true);
    await this.runEngineMs(3200, { slots: [false, false, false, false] }, true);
    await this.publishRaw('parking/alerts', {
      id: `alt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      severity: 'INFO',
      code: 'EXIT_COMPLETED',
      message: 'Vehicle exited Slot 1; gate returned safely to CLOSED.',
      source: 'simulator',
      timestamp: nowIso(),
    });
    await this.publishTelemetry('VEHICLE_EXIT_COMPLETED');
  }

  async runParkingFull() {
    console.log('\n--- [CPS Scenario] Parking Full (4/4 FULL, Entry Denied, Exit Permitted) ---');
    await this.resetAndPublishInitial({ slots: [true, true, true, true] });
    await sleep(this.cli.stepMs);
    await this.runEngineMs(160, { slots: [true, true, true, true], entryIr: true }, true);
    await this.runEngineMs(60, { slots: [true, true, true, true], entryIr: false }, true);
    await this.publishTelemetry('ENTRY_DENIED_FULL');

    // In --once or --with-exit mode, also demonstrate that Exit remains permitted when FULL
    if (this.cli.runOnce || this.cli.withExit) {
      await sleep(this.cli.stepMs);
      await this.runEngineMs(140, { slots: [true, true, true, true], exitIr: true }, true);
      await this.runEngineMs(1100, { slots: [true, true, true, true], exitIr: false }, true);
      await this.runEngineMs(900, { slots: [false, true, true, true], exitIr: false }, true);
      await this.runEngineMs(3200, { slots: [false, true, true, true] }, true);
      await this.publishTelemetry('FULL_LOT_EXIT_COMPLETED');
    }
  }

  async runObstacleDuringClosing() {
    console.log('\n--- [CPS Scenario] Obstacle During Gate Closing ---');
    await this.resetAndPublishInitial();
    await this.runEngineMs(140, { entryIr: true }, true);
    await this.runEngineMs(1100, { entryIr: false }, true);
    await this.runEngineMs(2300, {}, true);
    await this.runEngineMs(100, { obstacleDetected: true }, true);
    await this.publishTelemetry('GATE_BLOCKED_OBSTACLE');
    await sleep(this.cli.stepMs);
    await this.runEngineMs(3600, { obstacleDetected: false }, true);
    await this.publishRaw('parking/alerts', {
      id: `alt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      severity: 'INFO',
      code: 'OBSTACLE_CLEARED_CLOSED',
      message: 'Obstacle cleared; gate safely completed closing to CLOSED.',
      source: 'simulator',
      timestamp: nowIso(),
    });
    await this.publishTelemetry('OBSTACLE_CLEARED_CLOSED');
  }

  async runEmergencyStop() {
    console.log('\n--- [CPS Scenario] Emergency Stop During Gate Motion ---');
    await this.resetAndPublishInitial();
    await this.runEngineMs(140, { entryIr: true }, true);
    await this.runEngineMs(400, { entryIr: false }, true);
    await this.runEngineMs(100, { eStopButton: true }, true);
    await this.runEngineMs(40, { eStopButton: true, dashboardCmd: { kind: 'manual', action: 'OPEN' } }, true);
    await this.publishTelemetry('EMERGENCY_STOP_ACTIVE');
  }

  async runGateTimeout() {
    console.log('\n--- [CPS Scenario] Gate Opening Timeout -> Latched FAULT ---');
    await this.resetAndPublishInitial();
    await this.runEngineMs(140, { entryIr: true, servoJammedOpen: true }, true);
    await this.runEngineMs(this.engine.timing.T_max_open + 100, { entryIr: false, servoJammedOpen: true }, true);
    await this.publishTelemetry('GATE_OPEN_TIMEOUT_FAULT');
  }

  async runSensorFault() {
    console.log('\n--- [CPS Scenario] Slot 2 Sensor Stale Timeout -> Latched FAULT ---');
    await this.resetAndPublishInitial({ slots: [true, false, false, false] });
    await this.runEngineMs(
      this.engine.timing.T_sensor_stale + 100,
      { slots: [true, false, false, false], slotReadingValid: [true, false, true, true] },
      true
    );
    // Recover raw sensor WITHOUT reset: fault must stay latched
    await this.runEngineMs(
      200,
      { slots: [true, false, false, false], slotReadingValid: [true, true, true, true] },
      true
    );
    await this.publishTelemetry('SENSOR_FAULT_LATCHED');
  }

  async runMqttDisconnect() {
    console.log('\n--- [CPS Scenario] MQTT Disconnection While Local CPS Continues ---');
    await this.resetAndPublishInitial();
    await sleep(this.cli.stepMs);
    console.log('[sim] Simulating MQTT broker disconnect (local CPS continues autonomously)...');
    await new Promise((resolve) => this.client.end(false, resolve));
    this.engine.tick({ ...this.lastInputs, mqttConnected: false });

    // Local entry + obstacle block while disconnected
    await this.runEngineMs(140, { entryIr: true, mqttConnected: false }, false);
    await this.runEngineMs(1100, { entryIr: false, mqttConnected: false }, false);
    await this.runEngineMs(900, { slots: [true, false, false, false], entryIr: false, mqttConnected: false }, false);
    await this.runEngineMs(1400, { slots: [true, false, false, false], mqttConnected: false }, false);
    await this.runEngineMs(100, { slots: [true, false, false, false], obstacleDetected: true, mqttConnected: false }, false);
    await this.runEngineMs(3600, { slots: [true, false, false, false], obstacleDetected: false, mqttConnected: false }, false);

    console.log('[sim] Reconnecting to Mosquitto broker and syncing authoritative retained CPS state...');
    await this.connectMqtt();
    this.engine.tick({ ...this.lastInputs, mqttConnected: true });
    await this.flushEngineOutbox();
    await this.publishRaw('parking/alerts', {
      id: `alt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      severity: 'INFO',
      code: 'MQTT_RECONNECTED_SYNCED',
      message: 'Reconnected to Mosquitto; authoritative offline CPS state synced to Dashboard.',
      source: 'simulator',
      timestamp: nowIso(),
    });
    await this.publishTelemetry('MQTT_RECONNECTED_SYNCED');
  }

  async runFaultRecovery() {
    console.log('\n--- [CPS Scenario] Sensor Fault + Denied Commands + Explicit Safe Recovery ---');
    await this.resetAndPublishInitial();
    await this.runEngineMs(40, { slotHealthy: [false, true, true, true] }, true);
    await this.runEngineMs(20, { slotHealthy: [false, true, true, true], dashboardCmd: { kind: 'manual', action: 'OPEN' } }, true);
    await this.runEngineMs(20, { slotHealthy: [false, true, true, true], dashboardCmd: { kind: 'reset', action: 'RESET_FAULTS' } }, true);
    await sleep(this.cli.stepMs);
    await this.runEngineMs(40, { slotHealthy: [true, true, true, true], dashboardCmd: { kind: 'reset', action: 'RESET_FAULTS' } }, true);
    await this.publishTelemetry('FAULT_RECOVERED');
  }

  async executeScenario(name) {
    switch (name) {
      case 'default':
        await this.resetAndPublishInitial();
        await sleep(this.cli.stepMs);
        await this.runNormalEntry();
        await sleep(this.cli.stepMs);
        await this.runNormalExit();
        break;
      case 'baseline-2-occupied':
        await this.runBaseline2Occupied();
        break;
      case 'normal-entry':
        await this.resetAndPublishInitial();
        await sleep(this.cli.stepMs);
        await this.runNormalEntry();
        break;
      case 'normal-exit':
        await this.resetAndPublishInitial({ slots: [true, false, false, false] });
        await sleep(this.cli.stepMs);
        await this.runNormalExit();
        break;
      case 'parking-full':
        await this.runParkingFull();
        break;
      case 'obstacle-closing':
        await this.runObstacleDuringClosing();
        break;
      case 'emergency-stop':
        await this.runEmergencyStop();
        break;
      case 'gate-timeout':
        await this.runGateTimeout();
        break;
      case 'sensor-fault':
        await this.runSensorFault();
        break;
      case 'mqtt-disconnect':
        await this.runMqttDisconnect();
        break;
      case 'fault-recovery':
        await this.runFaultRecovery();
        break;
      default:
        throw new Error(`Unknown scenario "${name}". Valid options: ${VALID_SCENARIOS.join(', ')}`);
    }
  }

  async handleControlMessage(topic, rawPayload) {
    let payload;
    try {
      payload = JSON.parse(rawPayload);
    } catch (_err) {
      await this.publishRaw('parking/alerts', {
        id: `alt-${Date.now()}`,
        severity: 'WARNING',
        code: 'INVALID_CONTROL_JSON',
        message: `Malformed command on ${topic}`,
        source: 'simulator',
        timestamp: nowIso(),
      });
      return;
    }

    console.log(`[mqtt -> sim] ${topic}: ${JSON.stringify(payload)}`);
    const kind = topic.split('/').pop();
    const cmd = { kind, action: payload.action };

    // Route every command through SmartParkingCpsEngine as the local safety authority
    const stepInputs = { ...this.lastInputs, dashboardCmd: cmd };
    if (kind === 'emergency' && payload.action === 'ACTIVATE') {
      this.lastInputs.eStopButton = true;
      stepInputs.eStopButton = true;
    } else if (kind === 'emergency' && payload.action === 'RELEASE') {
      this.lastInputs.eStopButton = false;
      stepInputs.eStopButton = false;
    } else if (kind === 'reset' && payload.action === 'RESET_FAULTS') {
      this.lastInputs.servoJammedOpen = false;
      this.lastInputs.servoJammedClose = false;
    }

    this.engine.tick(stepInputs);
    await this.flushEngineOutbox();

    // Advance nominal servo sweep so OPENING -> OPEN or CLOSING -> CLOSED completes cleanly
    if (this.engine.gate.state === GATE_STATES.OPENING || this.engine.gate.state === GATE_STATES.CLOSING) {
      const travelMs = this.engine.gate.state === GATE_STATES.OPENING
        ? this.engine.timing.nominalOpenMs + 40
        : this.engine.timing.nominalCloseMs + 40;
      await this.runEngineMs(travelMs, { ...this.lastInputs, servoJammedOpen: false, servoJammedClose: false }, true);
    }

    await this.publishTelemetry(`CONTROL_${kind.toUpperCase()}_${payload.action || 'CMD'}`);
  }

  async connectMqtt() {
    this.client = mqtt.connect(BROKER_URL, {
      clientId: `smart-parking-sim-${process.pid}-${Math.random().toString(16).slice(2, 6)}`,
      connectTimeout: 5000,
      will: {
        topic: 'parking/system/state',
        payload: JSON.stringify({
          status: 'OFFLINE',
          mode: 'SIMULATION',
          offlineCapable: true,
          emergencyActive: false,
          source: 'simulator',
          timestamp: nowIso(),
        }),
        qos: 1,
        retain: true,
      },
    });

    await new Promise((resolve, reject) => {
      this.client.once('connect', resolve);
      this.client.once('error', reject);
    });

    console.log(`[sim] Connected to Mosquitto broker at ${BROKER_URL}`);
    await new Promise((resolve, reject) => {
      this.client.subscribe(CONTROL_TOPICS, { qos: 1 }, (err) => (err ? reject(err) : resolve()));
    });

    this.client.on('message', (topic, buf) => {
      this.handleControlMessage(topic, buf.toString('utf8')).catch((err) => {
        console.error('[sim] Control handler error:', err.message);
      });
    });
  }

  async run() {
    if (!VALID_SCENARIOS.includes(this.cli.scenario)) {
      throw new Error(`Unknown scenario "${this.cli.scenario}". Valid options: ${VALID_SCENARIOS.join(', ')}`);
    }

    await this.connectMqtt();
    await this.executeScenario(this.cli.scenario);

    if (this.cli.runOnce) {
      await this.publishRaw(
        'parking/system/state',
        {
          status: 'OFFLINE',
          mode: 'SIMULATION',
          offlineCapable: true,
          emergencyActive: this.engine.gate.emergencyLatched,
          uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
          source: 'simulator',
          timestamp: nowIso(),
        },
        { qos: 1, retain: true }
      );
      await new Promise((resolve) => this.client.end(false, resolve));
      console.log(`[sim] Completed scenario "${this.cli.scenario}" (--once) and disconnected cleanly.`);
      return;
    }

    console.log(`\n[sim] Scenario "${this.cli.scenario}" complete. Staying connected for dashboard parking/control/* commands (Ctrl+C to exit).`);
  }

  async stop() {
    if (!this.client) return;
    try {
      await this.publishRaw(
        'parking/system/state',
        {
          status: 'OFFLINE',
          mode: 'SIMULATION',
          offlineCapable: true,
          emergencyActive: this.engine.gate.emergencyLatched,
          uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
          source: 'simulator',
          timestamp: nowIso(),
        },
        { qos: 1, retain: true }
      );
    } catch (_err) {
      // Ignore disconnect race
    }
    await new Promise((resolve) => this.client.end(false, resolve));
  }
}

if (require.main === module) {
  const cli = parseCliArgs(process.argv);
  if (cli.help) {
    console.log('Usage: node simulations/simulator.js [--scenario <name>] [--once] [--with-exit] [--step-ms <ms>]');
    console.log(`Available scenarios: ${VALID_SCENARIOS.join(', ')}`);
    process.exit(0);
  }
  const sim = new IntegratedCpsMqttSimulator(cli);

  process.on('SIGINT', async () => {
    await sim.stop();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    await sim.stop();
    process.exit(0);
  });

  sim.run().catch((err) => {
    console.error('[sim] Fatal error:', err.message);
    process.exit(1);
  });
}

module.exports = {
  IntegratedCpsMqttSimulator,
  VALID_SCENARIOS,
  ALERT_CODE_MAP,
};
