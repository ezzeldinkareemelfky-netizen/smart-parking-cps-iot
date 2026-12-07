/**
 * Integrated Simulator -> Mosquitto MQTT -> Dashboard Test Suite
 *
 * Tests the real end-to-end messaging and safety enforcement path:
 *   simulations/simulator.js (backed by cps-engine.js)
 *     -> Mosquitto (127.0.0.1:1883)
 *     -> dashboard/src/server.js + dashboard/src/mqttClient.js
 *     -> SSE (/api/events), REST (/api/state), and Control (/api/control)
 */

const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const DASHBOARD_PORT = Number(process.env.TEST_DASHBOARD_PORT || 3105);
const BASE_URL = `http://127.0.0.1:${DASHBOARD_PORT}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForDashboardReady(timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/api/state`);
      if (res.ok) {
        const data = await res.json();
        if (data.mqttStatus === 'CONNECTED') return data;
      }
    } catch (_err) {
      // Retry until ready
    }
    await sleep(150);
  }
  throw new Error('Timed out waiting for Dashboard HTTP + MQTT connection');
}

function openSseCollector() {
  const events = [];
  const req = http.get(`${BASE_URL}/api/events`, (res) => {
    let buffer = '';
    res.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (line.startsWith('data: ')) {
          try {
            events.push(JSON.parse(line.slice(6)));
          } catch (_err) {
            // Ignore malformed SSE lines
          }
        }
      }
    });
  });
  req.on('error', () => {});
  return {
    events,
    close: () => req.destroy(),
  };
}

function runSimulatorOnce(scenario) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['simulations/simulator.js', '--scenario', scenario, '--once', '--step-ms', '15'],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('exit', (code) => {
      if (code !== 0) {
        return reject(new Error(`Simulator scenario "${scenario}" exited ${code}: ${stderr || stdout}`));
      }
      resolve({ stdout, stderr });
    });
  });
}

function startSimulatorInteractive(scenario) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['simulations/simulator.js', '--scenario', scenario, '--step-ms', '15'],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGTERM');
        reject(new Error(`Timed out waiting for interactive simulator "${scenario}"`));
      }
    }, 15000);

    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
      if (!settled && stdout.includes('Staying connected')) {
        settled = true;
        clearTimeout(timer);
        resolve({
          child,
          stop: () => new Promise((done) => {
            child.once('exit', done);
            child.kill('SIGTERM');
          }),
        });
      }
    });

    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Interactive simulator "${scenario}" exited early (${code}): ${stderr || stdout}`));
      }
    });
  });
}

async function postControl(kind, action) {
  const res = await fetch(`${BASE_URL}/api/control`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, payload: { action } }),
  });
  const data = await res.json();
  assert.equal(res.status, 200, `Control ${kind}:${action} HTTP failed`);
  assert.equal(data.ok, true);
  return data;
}

async function getState() {
  const res = await fetch(`${BASE_URL}/api/state`);
  assert.equal(res.status, 200);
  return res.json();
}

async function runTests() {
  const dashboardProc = spawn(process.execPath, ['dashboard/src/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(DASHBOARD_PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let sse = null;
  const results = [];

  try {
    await waitForDashboardReady();
    sse = openSseCollector();
    await sleep(100);

    // IT-01: Default CPS entry + exit round-trip
    {
      const startLen = sse.events.length;
      await runSimulatorOnce('default');
      await sleep(150);
      const state = await getState();
      const slice = sse.events.slice(startLen);
      const gateStates = new Set(slice.map((e) => e.state.gate.state));
      const occCounts = new Set(slice.map((e) => e.state.occupancy.occupiedCount));

      assert.ok(gateStates.has('OPENING') && gateStates.has('OPEN') && gateStates.has('CLOSING') && gateStates.has('CLOSED'));
      assert.ok(occCounts.has(1) && occCounts.has(0));
      assert.equal(state.occupancy.occupiedCount, 0);
      assert.equal(state.occupancy.availableCount, 4);
      assert.equal(state.gate.state, 'CLOSED');
      assert.ok(state.alerts.some((a) => a.code === 'ENTRY_GRANTED'));
      results.push({ id: 'IT-01', name: 'CPS default entry/exit -> MQTT -> Dashboard SSE', status: 'PASS' });
    }

    // IT-02: Parking full (capacity=4, occupied=4, available=0, lotState=FULL, entry denied, exit permitted)
    {
      // Part A: Verify Dashboard displays 4/4 FULL and denies both Entry IR and Dashboard manual OPEN
      const sim = await startSimulatorInteractive('parking-full');
      try {
        await sleep(150);
        let state = await getState();
        assert.equal(state.occupancy.totalSlots, 4);
        assert.equal(state.occupancy.occupiedCount, 4);
        assert.equal(state.occupancy.availableCount, 0);
        assert.equal(state.occupancy.lotState, 'FULL');
        assert.equal(state.gate.state, 'CLOSED');
        assert.ok(state.alerts.some((a) => a.code === 'ENTRY_DENIED_FULL'));

        const alertCountBeforeManual = state.alerts.length;
        await postControl('manual', 'OPEN');
        await sleep(200);
        state = await getState();
        assert.equal(state.occupancy.totalSlots, 4);
        assert.equal(state.occupancy.occupiedCount, 4);
        assert.equal(state.occupancy.availableCount, 0);
        assert.equal(state.occupancy.lotState, 'FULL');
        assert.equal(state.gate.state, 'CLOSED');
        assert.ok(state.alerts.length > alertCountBeforeManual);
        assert.equal(state.alerts[0].code, 'ENTRY_DENIED_FULL');
      } finally {
        await sim.stop();
      }

      // Part B: Verify exit remains permitted from FULL (4 -> 3) via SSE transitions
      const startLen = sse.events.length;
      await runSimulatorOnce('parking-full');
      await sleep(150);
      const state = await getState();
      const slice = sse.events.slice(startLen);
      const fullSnapshotSeen = slice.some(
        (e) =>
          e.state.occupancy.totalSlots === 4 &&
          e.state.occupancy.occupiedCount === 4 &&
          e.state.occupancy.availableCount === 0 &&
          e.state.occupancy.lotState === 'FULL' &&
          e.state.gate.state === 'CLOSED'
      );
      const exitOpenSeen = slice.some(
        (e) => e.state.gate.state === 'OPENING' && e.state.gate.direction === 'EXIT'
      );

      assert.equal(fullSnapshotSeen, true, 'Expected 4/4 FULL snapshot in SSE stream');
      assert.equal(exitOpenSeen, true, 'Expected exit OPENING transition while lot was FULL');
      assert.ok(state.alerts.some((a) => a.code === 'ENTRY_DENIED_FULL'));
      assert.ok(state.alerts.some((a) => a.code === 'EXIT_GRANTED'));
      assert.equal(state.occupancy.totalSlots, 4);
      assert.equal(state.occupancy.occupiedCount, 3);
      assert.equal(state.occupancy.availableCount, 1);
      assert.equal(state.occupancy.lotState, 'AVAILABLE');
      assert.equal(state.gate.state, 'CLOSED');
      results.push({ id: 'IT-02', name: 'Parking full (4/4 FULL, ENTRY_DENIED_FULL, exit permitted)', status: 'PASS' });
    }

    // IT-03: Obstacle during closing
    {
      const startLen = sse.events.length;
      await runSimulatorOnce('obstacle-closing');
      await sleep(150);
      const state = await getState();
      const slice = sse.events.slice(startLen);
      const gateStates = new Set(slice.map((e) => e.state.gate.state));

      assert.ok(gateStates.has('HOLD_OBSTRUCTED'));
      assert.ok(state.alerts.some((a) => a.code === 'GATE_BLOCKED_OBSTACLE'));
      assert.equal(state.gate.state, 'CLOSED');
      results.push({ id: 'IT-03', name: 'Obstacle during closing -> HOLD_OBSTRUCTED -> CLOSED', status: 'PASS' });
    }

    // IT-04: Emergency Stop blocks Dashboard manual OPEN
    {
      const sim = await startSimulatorInteractive('emergency-stop');
      try {
        await sleep(150);
        let state = await getState();
        assert.equal(state.gate.state, 'FAULT_SAFE');
        assert.equal(state.system.emergencyActive, true);
        assert.ok(state.alerts.some((a) => a.code === 'EMERGENCY_ACTIVE'));

        await postControl('manual', 'OPEN');
        await sleep(200);
        state = await getState();
        assert.equal(state.gate.state, 'FAULT_SAFE');
        assert.ok(state.alerts.some((a) => a.code === 'MANUAL_DENIED_EMERGENCY'));

        await postControl('emergency', 'RELEASE');
        await sleep(200);
        state = await getState();
        assert.equal(state.gate.state, 'CLOSED');
        assert.equal(state.system.emergencyActive, false);
        results.push({ id: 'IT-04', name: 'Emergency blocks Dashboard manual OPEN & releases safely', status: 'PASS' });
      } finally {
        await sim.stop();
      }
    }

    // IT-05: Gate timeout latches FAULT and rejects Dashboard manual OPEN
    {
      const sim = await startSimulatorInteractive('gate-timeout');
      try {
        await sleep(150);
        let state = await getState();
        assert.equal(state.gate.state, 'FAULT_SAFE');
        assert.equal(state.system.mode, 'FAULT');
        assert.ok(state.alerts.some((a) => a.code === 'GATE_TIMEOUT'));

        await postControl('manual', 'OPEN');
        await sleep(200);
        state = await getState();
        assert.equal(state.gate.state, 'FAULT_SAFE');
        assert.ok(state.alerts.some((a) => a.code === 'MANUAL_DENIED_FAULT'));

        await postControl('reset', 'RESET_FAULTS');
        await sleep(200);
        state = await getState();
        assert.equal(state.gate.state, 'CLOSED');
        results.push({ id: 'IT-05', name: 'Gate timeout latches FAULT, rejects manual OPEN, resets cleanly', status: 'PASS' });
      } finally {
        await sim.stop();
      }
    }

    // IT-06: Sensor fault latches FAULT, uses Option A confirmed-available counts, and recovers only on valid reset
    {
      const sim = await startSimulatorInteractive('sensor-fault');
      try {
        await sleep(150);
        let state = await getState();
        assert.equal(state.occupancy.capacity, 4);
        assert.equal(state.occupancy.totalSlots, 4);
        assert.equal(state.occupancy.occupiedCount, 1);
        assert.equal(state.occupancy.availableCount, 2);
        assert.equal(state.occupancy.faultCount, 1);
        assert.equal(state.occupancy.unknownCount, 0);
        assert.equal(
          state.occupancy.occupiedCount +
            state.occupancy.availableCount +
            state.occupancy.faultCount +
            state.occupancy.unknownCount,
          state.occupancy.capacity
        );
        assert.equal(state.occupancy.entryAllowed, false);
        assert.equal(state.occupancy.lotState, 'DEGRADED');
        assert.equal(state.gate.state, 'FAULT_SAFE');
        assert.ok(state.alerts.some((a) => a.code === 'SENSOR_FAULT'));

        await postControl('manual', 'OPEN');
        await sleep(200);
        state = await getState();
        assert.equal(state.gate.state, 'FAULT_SAFE');
        assert.ok(state.alerts.some((a) => a.code === 'MANUAL_DENIED_FAULT'));

        await postControl('reset', 'RESET_FAULTS');
        await sleep(200);
        state = await getState();
        assert.equal(state.occupancy.lotState, 'AVAILABLE');
        assert.equal(state.occupancy.occupiedCount, 1);
        assert.equal(state.occupancy.availableCount, 3);
        assert.equal(state.occupancy.faultCount, 0);
        assert.equal(state.occupancy.unknownCount, 0);
        assert.equal(state.occupancy.entryAllowed, true);
        assert.equal(state.gate.state, 'CLOSED');
        results.push({ id: 'IT-06', name: 'Sensor fault Option A counts (1/2/1/0) & valid reset recovery', status: 'PASS' });
      } finally {
        await sim.stop();
      }
    }

    // IT-07: MQTT disconnect offline execution + reconnect retained sync
    {
      await runSimulatorOnce('mqtt-disconnect');
      await sleep(150);
      const state = await getState();
      assert.equal(state.occupancy.occupiedCount, 1);
      assert.equal(state.occupancy.availableCount, 3);
      assert.equal(state.gate.state, 'CLOSED');
      results.push({ id: 'IT-07', name: 'Offline CPS execution + retained sync on MQTT reconnect', status: 'PASS' });
    }

    console.log('\n=== Integrated Simulator -> MQTT -> Dashboard Test Summary ===');
    for (const r of results) {
      console.log(`[${r.status}] ${r.id}: ${r.name}`);
    }
    console.log(`\nTotal: ${results.length} | Passed: ${results.length} | Failed: 0`);
  } finally {
    if (sse) sse.close();
    dashboardProc.kill('SIGTERM');
    await sleep(200);
  }
}

runTests().catch((err) => {
  console.error('[FAIL] Integration test error:', err);
  process.exit(1);
});
