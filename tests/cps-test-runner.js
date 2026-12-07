/**
 * CPS Executable Simulation & Invariant Test Suite
 *
 * Runs all 12 CPS test cases against simulations/cps-engine.js and
 * simulations/cps-runner.js, asserts SP-01..SP-10 invariants, prints a
 * PASS/FAIL summary, and writes tests/cps-test-results.md.
 *
 * NOTE: This is executable simulation and invariant testing, NOT formal
 * model checking (e.g., UPPAAL / nuXmv).
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_TIMING_ASSUMPTIONS, PARKING_STATES, GATE_STATES } = require('../simulations/cps-engine');
const { SCENARIOS } = require('../simulations/cps-runner');

const RESULTS_PATH = path.join(__dirname, 'cps-test-results.md');

function findScenario(id) {
  const s = SCENARIOS.find((item) => item.id === id);
  if (!s) throw new Error(`Missing scenario ${id}`);
  return s;
}

function formatStateSummary(snap) {
  return `Parking=${snap.parking.state}(occ=${snap.parking.occupied}/${snap.parking.capacity}, entryAllowed=${snap.parking.entryAllowed}), Gate=${snap.gate.state}(angle=${snap.gate.angleDeg}, servo=${snap.gate.servoEnabled})`;
}

function formatTransitions(transitions) {
  if (!transitions || transitions.length === 0) return 'None';
  return transitions
    .map((t) => `t=${t.timeMs}ms ${t.controller}: ${t.from} -> ${t.to} (${t.reason})`)
    .join('; ');
}

const TEST_CASES = [
  {
    id: 'CPS-T01',
    scenarioId: 'SCN-01',
    title: 'Normal vehicle entry when space is available',
    inputEvent: 'Entry IR active (140ms) -> Gate opens -> Slot 1 HC-SR04 occupied (900ms) -> Gate closes',
    expected: 'Gate transitions CLOSED -> OPENING -> OPEN -> CLOSING -> CLOSED; Parking transitions EMPTY -> PARTIALLY_OCCUPIED (occupied=1); SP-01 and SP-08 hold.',
    properties: ['SP-01', 'SP-08'],
    verify(res) {
      assert.equal(res.engine.invariantViolations.length, 0, 'Invariant violation detected');
      const gateSeq = res.engine.transitions.filter((t) => t.controller === 'GateController').map((t) => t.to);
      assert.deepEqual(gateSeq, [GATE_STATES.OPENING, GATE_STATES.OPEN, GATE_STATES.CLOSING, GATE_STATES.CLOSED]);
      assert.equal(res.final.parking.state, PARKING_STATES.PARTIALLY_OCCUPIED);
      assert.equal(res.final.parking.occupied, 1);
      assert.equal(res.final.gate.state, GATE_STATES.CLOSED);
      return formatStateSummary(res.final);
    },
  },
  {
    id: 'CPS-T02',
    scenarioId: 'SCN-02',
    title: 'Normal vehicle exit',
    inputEvent: 'Slot 1 starts occupied -> Exit IR active (140ms) -> Gate opens -> Slot 1 vacated (900ms) -> Gate closes',
    expected: 'Gate completes OPENING -> OPEN -> CLOSING -> CLOSED; Parking transitions PARTIALLY_OCCUPIED -> EMPTY (occupied=0); SP-08 holds.',
    properties: ['SP-08'],
    verify(res) {
      assert.equal(res.engine.invariantViolations.length, 0, 'Invariant violation detected');
      assert.equal(res.initial.parking.occupied, 1);
      assert.equal(res.final.parking.state, PARKING_STATES.EMPTY);
      assert.equal(res.final.parking.occupied, 0);
      assert.equal(res.final.gate.state, GATE_STATES.CLOSED);
      return formatStateSummary(res.final);
    },
  },
  {
    id: 'CPS-T03',
    scenarioId: 'SCN-03',
    title: 'Entry denied when occupied == capacity (exit still permitted)',
    inputEvent: 'Lot FULL (4/4) -> Entry IR active (160ms) -> then Exit IR active (140ms) and Slot 1 vacated',
    expected: 'Entry IR keeps Gate CLOSED (LOT_FULL_DENIED); Exit IR opens Gate, Slot 1 vacates -> PARTIALLY_OCCUPIED (occupied=3); SP-01 and SP-08 hold.',
    properties: ['SP-01', 'SP-08'],
    verify(res) {
      assert.equal(res.engine.invariantViolations.length, 0, 'Invariant violation detected');
      assert.equal(res.afterEntryAttempt.gate.state, GATE_STATES.CLOSED);
      assert.ok(res.engine.alerts.some((a) => a.code === 'LOT_FULL_DENIED'), 'Expected LOT_FULL_DENIED alert');
      assert.equal(res.final.parking.state, PARKING_STATES.PARTIALLY_OCCUPIED);
      assert.equal(res.final.parking.occupied, 3);
      assert.equal(res.final.gate.state, GATE_STATES.CLOSED);
      return `AfterEntryDenied=${res.afterEntryAttempt.gate.state}; Final: ${formatStateSummary(res.final)}`;
    },
  },
  {
    id: 'CPS-T04',
    scenarioId: 'SCN-04',
    title: 'Obstacle detected during gate closing',
    inputEvent: 'Gate in CLOSING -> obstacleDetected=true (100ms) -> obstacleDetected=false (3600ms)',
    expected: 'Gate reacts within T_obstacle_react <= 50ms (20ms tick), transitions CLOSING -> BLOCKED, never closes while obstructed, recovers safely to CLOSED after clear.',
    properties: ['SP-02'],
    verify(res) {
      assert.equal(res.engine.invariantViolations.length, 0, 'Invariant violation detected');
      assert.equal(res.beforeObstacle.gate.state, GATE_STATES.CLOSING);
      assert.equal(res.duringObstacle.gate.state, GATE_STATES.BLOCKED);
      assert.ok(res.engine.gate.obstacleReactTimerMs <= res.engine.timing.T_obstacle_react, 'Obstacle reaction exceeded T_obstacle_react');
      assert.equal(res.final.gate.state, GATE_STATES.CLOSED);
      return `Before=${res.beforeObstacle.gate.state}, During=${res.duringObstacle.gate.state}(react=${res.engine.gate.obstacleReactTimerMs}ms), Final=${res.final.gate.state}`;
    },
  },
  {
    id: 'CPS-T05',
    scenarioId: 'SCN-05',
    title: 'Emergency Stop during gate movement',
    inputEvent: 'Gate OPENING -> eStopButton=true -> entryIr=true & manual OPEN -> emergency RELEASE',
    expected: 'Gate enters EMERGENCY immediately with servoEnabled=false, angle frozen, ignores entry & manual OPEN; safe RELEASE returns to CLOSED.',
    properties: ['SP-03'],
    verify(res) {
      assert.equal(res.engine.invariantViolations.length, 0, 'Invariant violation detected');
      assert.equal(res.beforeEstop.gate.state, GATE_STATES.OPENING);
      assert.equal(res.duringEstop.gate.state, GATE_STATES.EMERGENCY);
      assert.equal(res.duringEstop.gate.servoEnabled, false);
      assert.ok(res.engine.alerts.some((a) => a.code === 'MANUAL_DENIED_EMERGENCY'));
      assert.equal(res.final.gate.state, GATE_STATES.CLOSED);
      return `DuringEstop=${res.duringEstop.gate.state}(servo=${res.duringEstop.gate.servoEnabled}), Final=${res.final.gate.state}`;
    },
  },
  {
    id: 'CPS-T06',
    scenarioId: 'SCN-06',
    title: 'Gate opening timeout',
    inputEvent: 'Entry IR -> OPENING with servoJammedOpen=true beyond T_max_open (3000ms) -> jam cleared + Entry IR repeated without Reset',
    expected: 'Gate enters FAULT (GATE_OPEN_TIMEOUT) with servoEnabled=false and remains latched in FAULT (never auto-opens) when jam clears.',
    properties: ['SP-04', 'SP-05', 'SP-06'],
    verify(res) {
      assert.equal(res.engine.invariantViolations.length, 0, 'Invariant violation detected');
      assert.equal(res.duringFault.gate.state, GATE_STATES.FAULT);
      assert.equal(res.duringFault.gate.faultCode, 'GATE_OPEN_TIMEOUT');
      assert.equal(res.duringFault.gate.servoEnabled, false);
      assert.equal(res.final.gate.state, GATE_STATES.FAULT);
      assert.equal(res.final.gate.faultLatched, true);
      return `DuringFault=${res.duringFault.gate.state}(${res.duringFault.gate.faultCode}), Final=${res.final.gate.state}(latched=${res.final.gate.faultLatched})`;
    },
  },
  {
    id: 'CPS-T07',
    scenarioId: 'SCN-07',
    title: 'Gate closing timeout',
    inputEvent: 'Gate enters CLOSING with servoJammedClose=true beyond T_max_close (3000ms) -> then explicit resetButton=true',
    expected: 'Gate enters FAULT (GATE_CLOSE_TIMEOUT), disables servo, and stays latched until explicit reset returns it to CLOSED.',
    properties: ['SP-04', 'SP-05', 'SP-06'],
    verify(res) {
      assert.equal(res.engine.invariantViolations.length, 0, 'Invariant violation detected');
      assert.equal(res.duringFault.gate.state, GATE_STATES.FAULT);
      assert.equal(res.duringFault.gate.faultCode, 'GATE_CLOSE_TIMEOUT');
      assert.equal(res.duringFault.gate.servoEnabled, false);
      assert.equal(res.final.gate.state, GATE_STATES.CLOSED);
      assert.equal(res.final.gate.faultLatched, false);
      return `DuringFault=${res.duringFault.gate.state}(${res.duringFault.gate.faultCode}), AfterReset=${res.final.gate.state}`;
    },
  },
  {
    id: 'CPS-T08',
    scenarioId: 'SCN-08',
    title: 'Sensor fault or stale sensor (latched until explicit reset)',
    inputEvent: 'Slot 2 reading frozen > T_sensor_stale (5000ms) -> Slot 2 reading valid again + Entry IR (no reset) -> then resetButton=true',
    expected: 'Parking enters FAULT (SLOT_SENSOR_STALE), Gate enters FAULT interlock, fault stays latched after raw sensor recovers, and clears only on explicit safe reset.',
    properties: ['SP-04', 'SP-06'],
    verify(res) {
      assert.equal(res.engine.invariantViolations.length, 0, 'Invariant violation detected');
      assert.equal(res.duringFault.parking.state, PARKING_STATES.FAULT);
      assert.equal(res.duringFault.parking.faultCode, 'SLOT_SENSOR_STALE');
      assert.equal(res.duringFault.parking.occupiedCount, 1);
      assert.equal(res.duringFault.parking.available, 2);
      assert.equal(res.duringFault.parking.faultCount, 1);
      assert.equal(res.duringFault.parking.unknownCount, 0);
      assert.equal(res.duringFault.parking.entryAllowed, false);
      assert.equal(res.duringFault.gate.state, GATE_STATES.FAULT);
      assert.equal(res.afterRecoveryNoReset.parking.state, PARKING_STATES.FAULT);
      assert.equal(res.afterRecoveryNoReset.gate.state, GATE_STATES.FAULT);
      assert.equal(res.final.parking.state, PARKING_STATES.PARTIALLY_OCCUPIED);
      assert.equal(res.final.parking.available, 3);
      assert.equal(res.final.parking.faultCount, 0);
      assert.equal(res.final.gate.state, GATE_STATES.CLOSED);
      return `NoReset=${res.afterRecoveryNoReset.parking.state}/${res.afterRecoveryNoReset.gate.state} (occ=1,avail=2,fault=1), AfterReset=${formatStateSummary(res.final)}`;
    },
  },
  {
    id: 'CPS-T09',
    scenarioId: 'SCN-09',
    title: 'Dashboard manual command during a fault',
    inputEvent: 'Slot 1 fault active -> Dashboard manual OPEN & CLOSE -> unsafe Dashboard RESET -> restore sensor + valid Dashboard RESET',
    expected: 'Dashboard OPEN/CLOSE rejected with MANUAL_DENIED_FAULT; unsafe RESET rejected; valid RESET clears FAULT to EMPTY/CLOSED.',
    properties: ['SP-04', 'SP-06', 'SP-07'],
    verify(res) {
      assert.equal(res.engine.invariantViolations.length, 0, 'Invariant violation detected');
      assert.equal(res.afterUnsafeCmds.gate.state, GATE_STATES.FAULT);
      assert.equal(res.afterUnsafeReset.parking.state, PARKING_STATES.FAULT);
      assert.ok(res.engine.alerts.some((a) => a.code === 'MANUAL_DENIED_FAULT'));
      assert.ok(res.engine.alerts.some((a) => a.code === 'RESET_REJECTED'));
      assert.equal(res.final.parking.state, PARKING_STATES.EMPTY);
      assert.equal(res.final.gate.state, GATE_STATES.CLOSED);
      return `AfterUnsafeReset=${res.afterUnsafeReset.parking.state}, AfterValidReset=${formatStateSummary(res.final)}`;
    },
  },
  {
    id: 'CPS-T10',
    scenarioId: 'SCN-10',
    title: 'MQTT disconnection while local safety logic continues',
    inputEvent: 'mqttConnected=false -> Entry IR -> Slot 1 occupied -> obstacle during CLOSING -> clear -> close -> mqttConnected=true',
    expected: 'Zero MQTT messages published while disconnected; local entry, anti-crush BLOCKED, and Slot 1 occupancy complete offline; retained snapshot syncs on reconnect.',
    properties: ['SP-09', 'SP-02', 'SP-03'],
    verify(res) {
      assert.equal(res.engine.invariantViolations.length, 0, 'Invariant violation detected');
      assert.equal(res.outboxCountBeforeReconnect, 0, 'Unexpected MQTT publish while offline');
      assert.equal(res.offlineBlocked.gate.state, GATE_STATES.BLOCKED);
      assert.equal(res.offlineEstop.gate.state, GATE_STATES.EMERGENCY);
      assert.equal(res.offlineEstop.gate.servoEnabled, false);
      assert.equal(res.offlineDone.parking.occupied, 1);
      assert.equal(res.offlineDone.gate.state, GATE_STATES.CLOSED);
      assert.ok(res.engine.mqttOutbox.length > 0, 'Expected MQTT sync on reconnect');
      return `OfflineBlocked=${res.offlineBlocked.gate.state}, OfflineEstop=${res.offlineEstop.gate.state}, OfflineDone=${formatStateSummary(res.offlineDone)}, ReconnectMsgs=${res.engine.mqttOutbox.length}`;
    },
  },
  {
    id: 'CPS-T11',
    scenarioId: 'SCN-11',
    title: 'ESP32 reboot/boot-settle while cars are already present',
    inputEvent: 'Boot with Slots 1 & 3 occupied (skipBoot=false) -> Entry IR during T_boot_settle -> finish T_boot_settle (1500ms)',
    expected: 'Gate stays CLOSED during boot settle; after T_boot_settle, Parking initializes PARTIALLY_OCCUPIED with occupied=2.',
    properties: ['SP-08', 'SP-10'],
    verify(res) {
      assert.equal(res.engine.invariantViolations.length, 0, 'Invariant violation detected');
      assert.equal(res.duringBoot.parking.booting, true);
      assert.equal(res.duringBoot.parking.unknownCount, 4);
      assert.equal(res.duringBoot.parking.available, 0);
      assert.equal(res.duringBoot.gate.state, GATE_STATES.CLOSED);
      assert.equal(res.final.parking.booting, false);
      assert.equal(res.final.parking.state, PARKING_STATES.PARTIALLY_OCCUPIED);
      assert.equal(res.final.parking.occupied, 2);
      assert.equal(res.final.parking.available, 2);
      assert.equal(res.final.parking.unknownCount, 0);
      assert.equal(res.final.gate.state, GATE_STATES.CLOSED);
      return `DuringBoot=${res.duringBoot.gate.state}(booting=${res.duringBoot.parking.booting},unk=${res.duringBoot.parking.unknownCount}), Final=${formatStateSummary(res.final)}`;
    },
  },
  {
    id: 'CPS-T12',
    scenarioId: 'SCN-12',
    title: 'Occupancy counter mismatch & bounds protection',
    inputEvent: 'Slot 1 occupied -> injectOccupiedCount=3 past T_counter_reconcile -> forceCounterOutOfBounds=INC_OVER_FULL -> resetButton=true',
    expected: 'Mismatch triggers Parking FAULT (OCCUPANCY_MISMATCH); occupied stays within [0, 4]; explicit reset reconciles occupied=1 and returns PARTIALLY_OCCUPIED.',
    properties: ['SP-04', 'SP-06', 'SP-08'],
    verify(res) {
      assert.equal(res.engine.invariantViolations.length, 0, 'Invariant violation detected');
      assert.equal(res.duringMismatch.parking.state, PARKING_STATES.FAULT);
      assert.equal(res.duringMismatch.parking.faultCode, 'OCCUPANCY_MISMATCH');
      assert.ok(res.afterClamp.parking.occupied >= 0 && res.afterClamp.parking.occupied <= 4);
      assert.equal(res.final.parking.state, PARKING_STATES.PARTIALLY_OCCUPIED);
      assert.equal(res.final.parking.occupied, 1);
      return `DuringMismatch=${res.duringMismatch.parking.state}(${res.duringMismatch.parking.faultCode}), Final=${formatStateSummary(res.final)}`;
    },
  },
];

function runAllTests() {
  const results = [];
  for (const tc of TEST_CASES) {
    const scenario = findScenario(tc.scenarioId);
    let status = 'PASS';
    let actual = '';
    let simResult;
    try {
      simResult = scenario.run();
      actual = tc.verify(simResult);
    } catch (err) {
      status = 'FAIL';
      actual = `Error: ${err.message}`;
    }

    results.push({
      id: tc.id,
      scenarioId: tc.scenarioId,
      title: tc.title,
      initialState: simResult ? formatStateSummary(simResult.initial) : 'N/A',
      inputEvent: tc.inputEvent,
      transitions: simResult ? formatTransitions(simResult.engine.transitions) : 'N/A',
      expected: tc.expected,
      actual,
      properties: tc.properties,
      status,
    });
  }
  return results;
}

function buildMarkdownReport(results) {
  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  const generatedAt = new Date().toISOString();

  const lines = [];
  lines.push('# CPS Executable Simulation & Invariant Test Results');
  lines.push('');
  lines.push(`> **Executed At:** ${generatedAt}  `);
  lines.push('> **Test Method:** Deterministic non-blocking tick simulation (`simulations/cps-engine.js`, `T_tick = 20 ms`) with per-tick invariant checks.  ');
  lines.push('> **Verification Boundary:** This is **executable simulation and invariant testing**, **NOT** formal model checking (UPPAAL / nuXmv verification has not been performed). No physical ESP32 hardware was connected.');
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 1. Summary');
  lines.push('');
  lines.push(`- **Total Tests:** ${results.length}`);
  lines.push(`- **Passed:** ${passed}`);
  lines.push(`- **Failed:** ${failed}`);
  lines.push('');
  lines.push('| Test ID | Scenario | Safety Properties | Result |');
  lines.push('| :-: | :--- | :--- | :-: |');
  for (const r of results) {
    lines.push(`| **${r.id}** | ${r.title} | ${r.properties.join(', ')} | **${r.status}** |`);
  }

  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 2. Configurable Timing Assumptions Used (`cps/timing-model.md`)');
  lines.push('');
  lines.push('| Parameter | Value `[ASSUMPTION]` |');
  lines.push('| :--- | :---: |');
  for (const [k, v] of Object.entries(DEFAULT_TIMING_ASSUMPTIONS)) {
    lines.push(`| \`${k}\` | \`${v} ms\` |`);
  }

  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 3. Detailed Test Cases');
  lines.push('');
  for (const r of results) {
    lines.push(`### ${r.id} — ${r.title} (${r.status})`);
    lines.push(`- **Initial State:** ${r.initialState}`);
    lines.push(`- **Input / Event:** ${r.inputEvent}`);
    lines.push(`- **State Transitions:** ${r.transitions}`);
    lines.push(`- **Expected Result:** ${r.expected}`);
    lines.push(`- **Actual Result:** ${r.actual}`);
    lines.push(`- **Safety Properties Checked:** ${r.properties.join(', ')}`);
    lines.push(`- **Status:** **${r.status}**`);
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push('## 4. Safety Invariants Checked (`SP-01`–`SP-10`)');
  lines.push('');
  lines.push('| Property | Verified By | Status |');
  lines.push('| :-: | :--- | :-: |');
  const spMap = {
    'SP-01': 'CPS-T01, CPS-T03 (+ every tick)',
    'SP-02': 'CPS-T04, CPS-T10 (+ every tick)',
    'SP-03': 'CPS-T05, CPS-T10 (+ every tick)',
    'SP-04': 'CPS-T06, CPS-T07, CPS-T08, CPS-T09, CPS-T12 (+ every tick)',
    'SP-05': 'CPS-T06, CPS-T07',
    'SP-06': 'CPS-T06, CPS-T07, CPS-T08, CPS-T09, CPS-T12',
    'SP-07': 'CPS-T09',
    'SP-08': 'CPS-T01, CPS-T02, CPS-T03, CPS-T11, CPS-T12 (+ every tick)',
    'SP-09': 'CPS-T10',
    'SP-10': 'CPS-T11',
  };
  for (const [sp, tests] of Object.entries(spMap)) {
    const relatedIds = tests.match(/CPS-T\d+/g) || [];
    const anyFail = results.some((r) => relatedIds.includes(r.id) && r.status === 'FAIL');
    lines.push(`| **${sp}** | ${tests} | **${anyFail ? 'FAIL' : 'PASS'}** |`);
  }

  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 5. Note on Existing `simulations/simulator.js`');
  lines.push('');
  lines.push('- `simulations/simulator.js` (created in the MQTT Foundation step) remains preserved untouched so existing Dashboard MQTT demos continue to work unchanged.');
  lines.push('- Minor behavioral difference noted for future alignment: `simulations/simulator.js` is a simplified mock publisher that accepts `parking/control/manual OPEN` without checking `occupied < 4` or `FAULT`, and treats `parking/control/reset` as clearing `emergencyActive` directly. Full CPS safety guards are implemented in `simulations/cps-engine.js`.');
  lines.push('');

  return `${lines.join('\n')}`;
}

const results = runAllTests();
const report = buildMarkdownReport(results);
fs.writeFileSync(RESULTS_PATH, report, 'utf8');

console.log('=== CPS Executable Simulation & Invariant Test Summary ===');
for (const r of results) {
  console.log(`[${r.status}] ${r.id} (${r.properties.join(', ')}): ${r.title}`);
  if (r.status === 'FAIL') {
    console.log(`       Actual: ${r.actual}`);
  }
}
const passed = results.filter((r) => r.status === 'PASS').length;
const failed = results.filter((r) => r.status === 'FAIL').length;
console.log(`\nTotal: ${results.length} | Passed: ${passed} | Failed: ${failed}`);
console.log(`Report saved to: ${RESULTS_PATH}`);

process.exit(failed > 0 ? 1 : 0);
