# CPS Presentation & Demonstration Scenarios Guide

> **Purpose:** Reference guide for demonstrating all 9 CPS safety and IoT scenarios using the integrated Mock Simulator (`simulations/simulator.js`), local Mosquitto (`127.0.0.1:1883`), and the Web Dashboard (`http://127.0.0.1:3000`).  
> **Hardware Note:** No physical ESP32 hardware is connected; all scenarios execute deterministically through `SmartParkingCpsEngine` (`simulations/cps-engine.js`).

---

## Prerequisites

1. Ensure Mosquitto is listening on `127.0.0.1:1883`.
2. Start the Dashboard server in Terminal 1:
   ```powershell
   cd d:\Projects\smart-parking-cps-iot\dashboard
   npm start
   ```
3. Open `http://127.0.0.1:3000` in your browser.
4. Run any scenario below in Terminal 2 from `d:\Projects\smart-parking-cps-iot` (append `--once` for single-pass exit, or omit `--once` to stay connected for interactive Dashboard button testing; use `--step-ms 250` for faster/slower pacing).

---

## Scenarios Matrix & Expected Dashboard Behavior

### 0. `baseline-2-occupied` (50% Presentation Baseline)
- **Command:** `node simulations/simulator.js --scenario baseline-2-occupied`
- **MQTT Sequence:** Publishes `parking/system/state` (`status: ONLINE, mode: SIMULATION, emergencyActive: false`), `parking/slots/1..2/state` (`OCCUPIED`), `parking/slots/3..4/state` (`FREE`), `parking/occupancy/state` (`capacity: 4, occupiedCount: 2, availableCount: 2, faultCount: 0, unknownCount: 0, entryAllowed: true, lotState: PARTIALLY_OCCUPIED`), `parking/gate/state` (`CLOSED`), `INFO` alert `BASELINE_2_OCCUPIED_READY`, and telemetry `BASELINE_2_OCCUPIED`.
- **Expected Dashboard Result:** `MODE: SIMULATION` badge, Occupied = `2`, Confirmed Available = `2`, Occupancy Rate = `50%` (green), Slots 1–2 red (`OCCUPIED`, `Sensor: HC-SR04 SIMULATED`), Slots 3–4 green (`AVAILABLE`, `Sensor: HC-SR04 SIMULATED`), Gate `CLOSED`, Safety Health shows `4/4 Slots SIMULATED`.

### 1. `normal-entry`
- **Command:** `node simulations/simulator.js --scenario normal-entry`
- **MQTT Sequence:** `parking/system/state` (`ONLINE`), `parking/slots/1..4/state` (`FREE`), `parking/gate/state` (`OPENING -> OPEN -> CLOSING -> CLOSED`), `parking/slots/1/state` (`OCCUPIED`), `parking/occupancy/state` (`occupiedCount: 1, availableCount: 3, lotState: AVAILABLE`), alerts (`SIMULATOR_READY`, `ENTRY_GRANTED`, `ENTRY_COMPLETED`).
- **Expected Dashboard Result:** Slot 1 turns **red (`OCCUPIED`)**, Slots 2–4 remain **green (`AVAILABLE`)**, Occupied = `1`, Available = `3`, Occupancy Rate = `25%` (green), Gate animates open (`90°`) and returns to `CLOSED` (`0°`), Timeline & INFO alerts record `ENTRY_GRANTED` and `ENTRY_COMPLETED`.

### 2. `normal-exit`
- **Command:** `node simulations/simulator.js --scenario normal-exit`
- **MQTT Sequence:** Initializes Slot 1 `OCCUPIED` (`1/4`), Exit IR triggers `OPENING (EXIT) -> OPEN`, Slot 1 updates to `FREE`, `occupancy/state` updates to `occupiedCount: 0, availableCount: 4`, Gate closes (`CLOSING -> CLOSED`), alerts (`EXIT_GRANTED`, `EXIT_COMPLETED`).
- **Expected Dashboard Result:** Slot 1 transitions from **red (`OCCUPIED`)** to **green (`AVAILABLE`)**, Occupied = `0`, Available = `4`, Occupancy Rate = `0%`, Gate completes exit cycle to `CLOSED`.

### 3. `parking-full`
- **Command:** `node simulations/simulator.js --scenario parking-full` *(add `--with-exit` or `--once` to also execute a permitted exit after entry denial)*
- **MQTT Sequence:** Initializes all 4 slots `OCCUPIED` (`totalSlots: 4, occupiedCount: 4, availableCount: 0, lotState: FULL`), Entry IR triggers denial alert `ENTRY_DENIED_FULL` (`WARNING`) while Gate stays `CLOSED`. With `--with-exit` / `--once`, Exit IR opens Gate (`EXIT_GRANTED`) and reduces occupancy to `3/4`.
- **Expected Dashboard Result:** All 4 slots appear **red (`OCCUPIED`)**, Occupied = `4`, Available = `0`, Occupancy Rate = `100%` (red gauge/bar), `Entry: DENIED (Lot Full)`, Gate stays `CLOSED`, `WARNING` alert shows `ENTRY_DENIED_FULL`. Clicking **Manual Open Gate** in the Dashboard is also rejected (`ENTRY_DENIED_FULL`).

### 4. `obstacle-closing`
- **Command:** `node simulations/simulator.js --scenario obstacle-closing`
- **MQTT Sequence:** Gate opens (`OPENING -> OPEN`), starts `CLOSING`, obstacle injects `HOLD_OBSTRUCTED` (`obstructed: true`) with `WARNING` alert `GATE_BLOCKED_OBSTACLE`, then clears and closes safely (`OPEN -> CLOSING -> CLOSED`) with `INFO` alert `OBSTACLE_CLEARED_CLOSED`.
- **Expected Dashboard Result:** During obstruction, Gate card & visual stage switch to **amber `BLOCKED`** with pulsing border and visible `OBSTACLE` marker; Gate Zone IR reads `OBSTRUCTED`; once clear, barrier completes safe closure to `CLOSED` and Timeline records both events.

### 5. `emergency-stop`
- **Command:** `node simulations/simulator.js --scenario emergency-stop`
- **MQTT Sequence:** Gate starts `OPENING`, Emergency Stop asserts `FAULT_SAFE` (`cpsGateState: EMERGENCY`), `parking/system/state` (`mode: EMERGENCY, emergencyActive: true`), `CRITICAL` alert `EMERGENCY_ACTIVE`, and subsequent `manual OPEN` emits `WARNING` alert `MANUAL_DENIED_EMERGENCY`.
- **Expected Dashboard Result:** Header badges switch to **red** (`MODE: EMERGENCY`), Gate state shows **`EMERGENCY`**, Safety Health shows **`ACTIVE — MOTION DISABLED`**, `CRITICAL` bucket highlights `EMERGENCY_ACTIVE`, `WARNING` bucket shows `MANUAL_DENIED_EMERGENCY`. Clicking **Manual Open Gate** is blocked; clicking **Release Emergency** returns Gate to `CLOSED`.

### 6. `gate-timeout`
- **Command:** `node simulations/simulator.js --scenario gate-timeout`
- **MQTT Sequence:** Gate attempts `OPENING` with simulated jam beyond `T_max_open (3000 ms)`, transitions to `FAULT_SAFE` (`cpsGateState: FAULT`), `system/state` (`mode: FAULT`), emits `CRITICAL` alert `GATE_TIMEOUT`.
- **Expected Dashboard Result:** Header shows `MODE: FAULT`, Gate state shows **`FAULT`**, Safety Health displays **`FAULT LATCHED (Gate)`**, `CRITICAL` alert displays `GATE_TIMEOUT`. Clicking **Manual Open Gate** is rejected with `MANUAL_DENIED_FAULT`; clicking **Reset Faults** clears the latched fault to `CLOSED`.

### 7. `sensor-fault`
- **Command:** `node simulations/simulator.js --scenario sensor-fault`
- **Occupancy Semantics (Option A / Confirmed Available):** `capacity = 4`, `occupiedCount = 1` (Slot 1), `availableCount = 2` (Slots 3 & 4 confirmed healthy & free), `faultCount = 1` (Slot 2 stale/faulted), `unknownCount = 0` (`1 + 2 + 1 + 0 = 4`), while `entryAllowed = false` (entry remains denied during `DEGRADED`/`FAULT`).
- **MQTT Sequence:** Slot 1 starts `OCCUPIED`, Slot 2 stops producing valid readings past `T_sensor_stale (5000 ms)`, `parking/slots/2/state` updates to `FAULT`, `occupancy/state` updates to `lotState: DEGRADED` (`cpsParkingState: FAULT, occupiedCount: 1, availableCount: 2, faultCount: 1, unknownCount: 0, entryAllowed: false`), Gate enters `FAULT_SAFE` interlock, emits `CRITICAL` alert `SENSOR_FAULT`. Raw sensor recovers without Reset, and fault remains latched.
- **Expected Dashboard Result:** Slot 1 is red (`OCCUPIED`), Slot 2 turns **amber (`! FAULT`, `Sensor: FAULT / STALE`)**, Slots 3 & 4 remain green (`AVAILABLE`), Confirmed Available card shows `2` with **`Entry: DENIED (1 Fault Slot)`**, Occupancy breakdown shows **`1 Occ · 2 Free · 1 Fault · 0 Unk`**, Safety Health shows **`3/4 OK (1 Fault)`** and **`FAULT LATCHED (Parking)`**, Gate shows **`FAULT`**, and `CRITICAL` alert displays `SENSOR_FAULT`. Remains latched until **Reset Faults** is sent.

### 8. `mqtt-disconnect`
- **Command:** `node simulations/simulator.js --scenario mqtt-disconnect`
- **MQTT Sequence:** Simulator initializes `0/4` (`ONLINE`), intentionally disconnects from Mosquitto (`OFFLINE`), performs a full local entry (`Slot 1` occupied) + closing obstacle block (`HOLD_OBSTRUCTED`) + safe closure offline, then reconnects and flushes retained state (`occupiedCount: 1, availableCount: 3, lotState: AVAILABLE, gate: CLOSED`) + `INFO` alert `MQTT_RECONNECTED_SYNCED`.
- **Expected Dashboard Result:** Briefly shows `CONTROLLER OFFLINE` during disconnect, then immediately synchronizes on reconnect to **1 Occupied / 3 Available (25%)**, Slot 1 **red (`OCCUPIED`)**, Gate **`CLOSED`**, and `MQTT_RECONNECTED_SYNCED` in Alerts & Timeline.

### 9. `fault-recovery`
- **Command:** `node simulations/simulator.js --scenario fault-recovery`
- **MQTT Sequence:** Injects Slot 1 sensor fault (`SENSOR_FAULT`, `DEGRADED`, `FAULT_SAFE`) -> attempts `manual OPEN` (`MANUAL_DENIED_FAULT`) -> attempts unsafe `reset` while sensor still unhealthy (`RESET_REJECTED`) -> restores sensor health and runs valid `reset` (`PARKING_FAULT_RESET`, `GATE_FAULT_RESET`, `lotState: AVAILABLE`, `gate: CLOSED`).
- **Expected Dashboard Result:** Watch the full safety lifecycle in the Alerts & Timeline panels: `CRITICAL SENSOR_FAULT` → `WARNING MANUAL_DENIED_FAULT` → `WARNING RESET_REJECTED` → `INFO PARKING_FAULT_RESET` & `GATE_FAULT_RESET`, finishing with all 4 slots green (`AVAILABLE`), `0/4` occupied, and Gate `CLOSED`.
