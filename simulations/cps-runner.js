/**
 * Deterministic CPS Simulation Scenario Runner
 *
 * Executes the 12 documented CPS scenarios from simulations/cps-scenarios.md
 * using simulated ticks (T_tick = 20 ms) without requiring physical hardware.
 *
 * Usage:
 *   node simulations/cps-runner.js             # Run all 12 scenarios
 *   node simulations/cps-runner.js SCN-04      # Run a specific scenario
 */

const { SmartParkingCpsEngine, DEFAULT_TIMING_ASSUMPTIONS } = require('./cps-engine');

function runTicks(engine, totalMs, inputFn) {
  const steps = Math.ceil(totalMs / engine.timing.T_tick);
  let last = engine.getSnapshot();
  for (let i = 0; i < steps; i += 1) {
    const inputs = typeof inputFn === 'function' ? inputFn(i, i * engine.timing.T_tick, engine) : (inputFn || {});
    last = engine.tick(inputs);
  }
  return last;
}

const SCENARIOS = [
  {
    id: 'SCN-01',
    name: 'Normal vehicle entry when space is available',
    properties: ['SP-01', 'SP-08'],
    run() {
      const engine = new SmartParkingCpsEngine();
      const initial = engine.getSnapshot();
      // Trigger Entry IR for debounce (120 ms), then wait OPENING (1000 ms), then occupy Slot 1
      runTicks(engine, 140, { slots: [false, false, false, false], entryIr: true });
      runTicks(engine, 1100, { slots: [false, false, false, false], entryIr: false });
      runTicks(engine, 900, { slots: [true, false, false, false], entryIr: false });
      runTicks(engine, 3200, { slots: [true, false, false, false] });
      return { engine, initial, final: engine.getSnapshot() };
    },
  },
  {
    id: 'SCN-02',
    name: 'Normal vehicle exit',
    properties: ['SP-08'],
    run() {
      const engine = new SmartParkingCpsEngine({ initialPlant: { slots: [true, false, false, false] } });
      const initial = engine.getSnapshot();
      runTicks(engine, 140, { slots: [true, false, false, false], exitIr: true });
      runTicks(engine, 1100, { slots: [true, false, false, false], exitIr: false });
      runTicks(engine, 900, { slots: [false, false, false, false], exitIr: false });
      runTicks(engine, 3200, { slots: [false, false, false, false] });
      return { engine, initial, final: engine.getSnapshot() };
    },
  },
  {
    id: 'SCN-03',
    name: 'Entry denied when occupied == capacity (exit still permitted)',
    properties: ['SP-01', 'SP-08'],
    run() {
      const engine = new SmartParkingCpsEngine({ initialPlant: { slots: [true, true, true, true] } });
      const initial = engine.getSnapshot();
      // Attempt entry when FULL
      runTicks(engine, 160, { slots: [true, true, true, true], entryIr: true });
      const afterEntryAttempt = engine.getSnapshot();
      // Then trigger Exit IR (must be permitted)
      runTicks(engine, 140, { slots: [true, true, true, true], exitIr: true });
      runTicks(engine, 1100, { slots: [true, true, true, true], exitIr: false });
      runTicks(engine, 900, { slots: [false, true, true, true], exitIr: false });
      runTicks(engine, 3200, { slots: [false, true, true, true] });
      return { engine, initial, afterEntryAttempt, final: engine.getSnapshot() };
    },
  },
  {
    id: 'SCN-04',
    name: 'Obstacle detected during gate closing',
    properties: ['SP-02'],
    run() {
      const engine = new SmartParkingCpsEngine();
      const initial = engine.getSnapshot();
      // Open gate via entry
      runTicks(engine, 140, { slots: [false, false, false, false], entryIr: true });
      runTicks(engine, 1100, { slots: [false, false, false, false], entryIr: false });
      // Wait for T_open_hold (2000 ms) so gate enters CLOSING and moves ~300 ms downward
      runTicks(engine, 2300, { slots: [false, false, false, false] });
      const beforeObstacle = engine.getSnapshot();
      // Inject obstacle during CLOSING
      runTicks(engine, 100, { slots: [false, false, false, false], obstacleDetected: true });
      const duringObstacle = engine.getSnapshot();
      // Clear obstacle and allow safe recovery + close
      runTicks(engine, 3600, { slots: [false, false, false, false], obstacleDetected: false });
      return { engine, initial, beforeObstacle, duringObstacle, final: engine.getSnapshot() };
    },
  },
  {
    id: 'SCN-05',
    name: 'Emergency Stop during gate movement',
    properties: ['SP-03'],
    run() {
      const engine = new SmartParkingCpsEngine();
      const initial = engine.getSnapshot();
      // Start opening
      runTicks(engine, 140, { slots: [false, false, false, false], entryIr: true });
      runTicks(engine, 400, { slots: [false, false, false, false], entryIr: false });
      const beforeEstop = engine.getSnapshot();
      // Assert E-Stop while OPENING; then attempt entry + manual open while E-Stop active
      runTicks(engine, 200, { slots: [false, false, false, false], eStopButton: true, entryIr: true });
      runTicks(engine, 100, {
        slots: [false, false, false, false],
        eStopButton: true,
        dashboardCmd: { kind: 'manual', action: 'OPEN' },
      });
      const duringEstop = engine.getSnapshot();
      // Safe release
      runTicks(engine, 40, {
        slots: [false, false, false, false],
        eStopButton: false,
        dashboardCmd: { kind: 'emergency', action: 'RELEASE' },
      });
      return { engine, initial, beforeEstop, duringEstop, final: engine.getSnapshot() };
    },
  },
  {
    id: 'SCN-06',
    name: 'Gate opening timeout',
    properties: ['SP-04', 'SP-05', 'SP-06'],
    run() {
      const engine = new SmartParkingCpsEngine();
      const initial = engine.getSnapshot();
      runTicks(engine, 140, { slots: [false, false, false, false], entryIr: true, servoJammedOpen: true });
      runTicks(engine, engine.timing.T_max_open + 100, {
        slots: [false, false, false, false],
        entryIr: false,
        servoJammedOpen: true,
      });
      const duringFault = engine.getSnapshot();
      // Verify fault stays latched even when jam clears & entry trigger repeats
      runTicks(engine, 200, { slots: [false, false, false, false], entryIr: true, servoJammedOpen: false });
      return { engine, initial, duringFault, final: engine.getSnapshot() };
    },
  },
  {
    id: 'SCN-07',
    name: 'Gate closing timeout',
    properties: ['SP-04', 'SP-05', 'SP-06'],
    run() {
      const engine = new SmartParkingCpsEngine();
      const initial = engine.getSnapshot();
      runTicks(engine, 140, { slots: [false, false, false, false], entryIr: true });
      runTicks(engine, 1100, { slots: [false, false, false, false], entryIr: false });
      runTicks(engine, 2100, { slots: [false, false, false, false], servoJammedClose: true });
      runTicks(engine, engine.timing.T_max_close + 100, {
        slots: [false, false, false, false],
        servoJammedClose: true,
      });
      const duringFault = engine.getSnapshot();
      // Explicit reset
      runTicks(engine, 40, { slots: [false, false, false, false], resetButton: true });
      return { engine, initial, duringFault, final: engine.getSnapshot() };
    },
  },
  {
    id: 'SCN-08',
    name: 'Sensor fault or stale sensor (latched until explicit reset)',
    properties: ['SP-04', 'SP-06'],
    run() {
      const engine = new SmartParkingCpsEngine({ initialPlant: { slots: [true, false, false, false] } });
      const initial = engine.getSnapshot();
      // Freeze slot 2 sensor past T_sensor_stale (5000 ms)
      runTicks(engine, engine.timing.T_sensor_stale + 100, {
        slots: [true, false, false, false],
        slotReadingValid: [true, false, true, true],
      });
      const duringFault = engine.getSnapshot();
      // Sensor becomes valid again WITHOUT reset -> must remain latched in FAULT
      runTicks(engine, 400, {
        slots: [true, false, false, false],
        slotReadingValid: [true, true, true, true],
        entryIr: true,
      });
      const afterRecoveryNoReset = engine.getSnapshot();
      // Explicit reset -> returns cleanly to PARTIALLY_OCCUPIED
      runTicks(engine, 40, {
        slots: [true, false, false, false],
        slotReadingValid: [true, true, true, true],
        resetButton: true,
      });
      return { engine, initial, duringFault, afterRecoveryNoReset, final: engine.getSnapshot() };
    },
  },
  {
    id: 'SCN-09',
    name: 'Dashboard manual command during a fault',
    properties: ['SP-04', 'SP-06', 'SP-07'],
    run() {
      const engine = new SmartParkingCpsEngine();
      const initial = engine.getSnapshot();
      // Induce slot sensor fault
      runTicks(engine, 60, {
        slots: [false, false, false, false],
        slotHealthy: [false, true, true, true],
      });
      const faultSnapshot = engine.getSnapshot();
      // Send manual OPEN and CLOSE from Dashboard while fault is latched
      runTicks(engine, 40, {
        slots: [false, false, false, false],
        slotHealthy: [false, true, true, true],
        dashboardCmd: { kind: 'manual', action: 'OPEN' },
      });
      runTicks(engine, 40, {
        slots: [false, false, false, false],
        slotHealthy: [false, true, true, true],
        dashboardCmd: { kind: 'manual', action: 'CLOSE' },
      });
      const afterUnsafeCmds = engine.getSnapshot();
      // Attempt reset while sensor still unhealthy -> rejected
      runTicks(engine, 40, {
        slots: [false, false, false, false],
        slotHealthy: [false, true, true, true],
        dashboardCmd: { kind: 'reset', action: 'RESET_FAULTS' },
      });
      const afterUnsafeReset = engine.getSnapshot();
      // Restore sensor health + valid reset -> clears FAULT
      runTicks(engine, 40, {
        slots: [false, false, false, false],
        slotHealthy: [true, true, true, true],
        dashboardCmd: { kind: 'reset', action: 'RESET_FAULTS' },
      });
      return { engine, initial, faultSnapshot, afterUnsafeCmds, afterUnsafeReset, final: engine.getSnapshot() };
    },
  },
  {
    id: 'SCN-10',
    name: 'MQTT disconnection while local safety logic continues',
    properties: ['SP-09', 'SP-02', 'SP-03'],
    run() {
      const engine = new SmartParkingCpsEngine({ initialPlant: { mqttConnected: false } });
      const initial = engine.getSnapshot();
      // Normal entry while MQTT is disconnected
      runTicks(engine, 140, { slots: [false, false, false, false], entryIr: true, mqttConnected: false });
      runTicks(engine, 1100, { slots: [false, false, false, false], entryIr: false, mqttConnected: false });
      runTicks(engine, 900, { slots: [true, false, false, false], entryIr: false, mqttConnected: false });
      // Trigger obstacle mid-CLOSING while offline
      runTicks(engine, 1400, { slots: [true, false, false, false], mqttConnected: false });
      runTicks(engine, 100, { slots: [true, false, false, false], obstacleDetected: true, mqttConnected: false });
      const offlineBlocked = engine.getSnapshot();
      // Clear obstacle and complete closing offline, verify offline E-Stop too, then reconnect MQTT
      runTicks(engine, 3600, { slots: [true, false, false, false], obstacleDetected: false, mqttConnected: false });
      runTicks(engine, 40, { slots: [true, false, false, false], eStopButton: true, mqttConnected: false });
      const offlineEstop = engine.getSnapshot();
      runTicks(engine, 40, {
        slots: [true, false, false, false],
        eStopButton: false,
        releaseEstop: true,
        mqttConnected: false,
      });
      const offlineDone = engine.getSnapshot();
      const outboxCountBeforeReconnect = engine.mqttOutbox.length;
      runTicks(engine, 40, { slots: [true, false, false, false], mqttConnected: true });
      return {
        engine,
        initial,
        offlineBlocked,
        offlineEstop,
        offlineDone,
        outboxCountBeforeReconnect,
        final: engine.getSnapshot(),
      };
    },
  },
  {
    id: 'SCN-11',
    name: 'ESP32 reboot/boot-settle while cars are already present',
    properties: ['SP-08', 'SP-10'],
    run() {
      // Boot with skipBoot: false and physical cars in Slots 1 & 3
      const engine = new SmartParkingCpsEngine({
        initialPlant: { slots: [true, false, true, false], skipBoot: false },
      });
      const initial = engine.getSnapshot();
      // During boot settle, even an entry trigger must hold CLOSED
      runTicks(engine, 400, { slots: [true, false, true, false], entryIr: true });
      const duringBoot = engine.getSnapshot();
      // Finish T_boot_settle (1500 ms total)
      runTicks(engine, engine.timing.T_boot_settle, { slots: [true, false, true, false], entryIr: false });
      return { engine, initial, duringBoot, final: engine.getSnapshot() };
    },
  },
  {
    id: 'SCN-12',
    name: 'Occupancy counter mismatch & bounds protection',
    properties: ['SP-04', 'SP-06', 'SP-08'],
    run() {
      const engine = new SmartParkingCpsEngine({ initialPlant: { slots: [true, false, false, false] } });
      const initial = engine.getSnapshot();
      // Inject corrupted occupiedCount = 3 while only Slot 1 is occupied past T_counter_reconcile
      runTicks(engine, engine.timing.T_counter_reconcile + 100, {
        slots: [true, false, false, false],
        injectOccupiedCount: 3,
      });
      const duringMismatch = engine.getSnapshot();
      // Test out-of-bounds clamp safety
      runTicks(engine, 40, {
        slots: [true, false, false, false],
        forceCounterOutOfBounds: 'INC_OVER_FULL',
      });
      const afterClamp = engine.getSnapshot();
      // Explicit reset reconciles occupied = 1
      runTicks(engine, 40, {
        slots: [true, false, false, false],
        resetButton: true,
      });
      return { engine, initial, duringMismatch, afterClamp, final: engine.getSnapshot() };
    },
  },
];

if (require.main === module) {
  const filterId = process.argv[2];
  const selected = filterId ? SCENARIOS.filter((s) => s.id === filterId) : SCENARIOS;
  if (selected.length === 0) {
    console.error(`Unknown scenario ID: ${filterId}`);
    process.exit(1);
  }

  console.log('=== CPS Simulation Runner (Executable Simulation, Non-Formal) ===');
  console.log('Timing Assumptions:', JSON.stringify(DEFAULT_TIMING_ASSUMPTIONS));
  for (const scn of selected) {
    const res = scn.run();
    console.log(`\n[${scn.id}] ${scn.name}`);
    console.log(`  Initial : Parking=${res.initial.parking.state} (occ=${res.initial.parking.occupied}), Gate=${res.initial.gate.state}`);
    console.log(`  Final   : Parking=${res.final.parking.state} (occ=${res.final.parking.occupied}), Gate=${res.final.gate.state}`);
    console.log(`  Violations: ${res.engine.invariantViolations.length}`);
    for (const tr of res.engine.transitions) {
      console.log(`    t=${tr.timeMs}ms ${tr.controller}: ${tr.from} -> ${tr.to} (${tr.reason})`);
    }
  }
}

module.exports = {
  SCENARIOS,
  runTicks,
};
