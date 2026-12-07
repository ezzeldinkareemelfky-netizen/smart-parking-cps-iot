# Mock MQTT Simulator & CPS Simulation — Smart Parking IoT + CPS

> **Purpose:** Routes simulated parking/gate events and Dashboard `parking/control/*` commands through `SmartParkingCpsEngine` (`simulations/cps-engine.js`) as the local safety authority and publishes real MQTT messages via Mosquitto (`127.0.0.1:1883`).

---

## Prerequisites

1. Local Eclipse Mosquitto broker running on `127.0.0.1:1883`.
2. Dashboard dependencies installed once inside `dashboard/`:
   ```powershell
   cd dashboard
   npm install
   ```
   *(The simulator reuses the `mqtt` package installed in `dashboard/node_modules`—no separate install is needed in `simulations/`.)*

---

## Running the Integrated CPS + MQTT Simulator (`simulations/simulator.js`)

### 1. Default Mode (Initial 4 Slots + Entry + Exit, then stays connected)
```powershell
node simulations/simulator.js
```

### 2. Single-Pass Mode (`--once`) and Step Pacing (`--step-ms`)
```powershell
node simulations/simulator.js --once --step-ms 150
```

### 3. CPS Scenario CLI Options (`--scenario <name>`)
Available scenarios routed through `SmartParkingCpsEngine` (see full Dashboard expectations in [docs/demo-scenarios.md](../docs/demo-scenarios.md)):
- `default` — Initial 4 `FREE` slots + 1 entry + 1 exit
- `baseline-2-occupied` — Deterministic 50% presentation baseline (`capacity=4, occupied=2, available=2, fault=0, unknown=0, lotState=PARTIALLY_OCCUPIED, gate=CLOSED, mode=SIMULATION`)
- `normal-entry` — Vehicle entry into Slot 1 (`EMPTY -> PARTIALLY_OCCUPIED`, `ENTRY_COMPLETED`)
- `normal-exit` — Vehicle exit from Slot 1 (`PARTIALLY_OCCUPIED -> EMPTY`, `EXIT_COMPLETED`)
- `parking-full` — Initializes `4/4` (`capacity=4, occupied=4, available=0, lotState=FULL`), denies Entry IR & Dashboard manual `OPEN` (`ENTRY_DENIED_FULL`), and stays `FULL` in interactive mode (with `--once` or `--with-exit`, also executes a permitted Exit `4 -> 3`)
- `obstacle-closing` — Obstacle during `CLOSING` (`GATE_BLOCKED_OBSTACLE` / `HOLD_OBSTRUCTED`) and safe recovery (`OBSTACLE_CLEARED_CLOSED`)
- `emergency-stop` — Emergency Stop disables gate (`FAULT_SAFE`), blocks manual `OPEN` (`MANUAL_DENIED_EMERGENCY`)
- `gate-timeout` — Opening timeout (`T_max_open = 3000 ms`) triggers latched `FAULT` (`GATE_TIMEOUT`)
- `sensor-fault` — Stale HC-SR04 timeout on Slot 2 (`T_sensor_stale = 5000 ms`) triggers latched `FAULT` (`SENSOR_FAULT`, `capacity=4, occupied=1, available=2, fault=1, unknown=0, lotState=DEGRADED, entryAllowed=false`)
- `mqtt-disconnect` — Disconnects from Mosquitto, completes local entry + anti-crush offline, reconnects & syncs retained state (`MQTT_RECONNECTED_SYNCED`)
- `fault-recovery` — Sensor fault + rejected manual/reset attempts + valid safe reset (`FAULT_RESET`)

Useful CLI flags:
- `--list` or `--help` — Print available scenarios and flags
- `--once` — Run the scenario once and disconnect cleanly
- `--with-exit` — In `parking-full` interactive mode, also run a permitted exit after entry denial
- `--step-ms <ms>` — Adjust pacing between state transitions (default `350` ms)

Example:
```powershell
node simulations/simulator.js --scenario obstacle-closing --once --step-ms 100
```

---

## Standalone Deterministic CPS Runner & Test Suite (No Broker Required)

- **Scenario runner:** `node simulations/cps-runner.js`
- **12-test CPS invariant suite:** `node tests/cps-test-runner.js` (results saved in [tests/cps-test-results.md](../tests/cps-test-results.md))
- **Integrated Simulator → MQTT → Dashboard test:** `node tests/mqtt-cps-integration-test.js`
