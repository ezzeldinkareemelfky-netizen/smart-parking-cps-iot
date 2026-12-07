# System Architecture — Smart Parking IoT + CPS Safety Controller

> **Stage:** Updated for CPS Software Core  
> **Note:** Architectural specifications and CPS contracts. Real ESP32 firmware has not been implemented yet.

---

## 1. Architectural Overview

The system follows a **local-first Cyber-Physical System (CPS) architecture** split into four logical layers:

1. **Physical Layer (Hardware / Simulated Plant):** 4x HC-SR04 slot sensors, 2x IR gate sensors, 1x shared reversible Servo barrier (external 5V + common GND), 0.96" I2C OLED, status LEDs, active buzzer, Emergency Stop button, and Reset button.
2. **Edge CPS Control Layer (ESP32 Firmware — Planned):** Deterministic non-blocking **Parking Controller FSM**, **Gate Controller FSM**, **CPS Safety Verifier**, **Fault Detector**, and **Local I/O Controller**.
3. **Messaging & Telemetry Layer (MQTT):** Local Eclipse Mosquitto broker (`127.0.0.1:1883`) transporting state updates, heartbeats, fault alerts, and supervised operator requests.
4. **Supervisory Layer (Web Dashboard & Simulation):** Plain HTML/CSS/JavaScript Dashboard with Node.js backend (`dashboard/`) plus software simulation (`simulations/`).

```
+-------------------------------------------------------------------------+
|                        SUPERVISORY & TEST LAYER                         |
|  [ Web Dashboard ]  <--->  [ MQTT Broker (Mosquitto) ]  <---> [ Sim/Tests ]
+-------------------------------------------------------------------------+
                                      ^
                                      | Wi-Fi / MQTT (Optional at runtime)
                                      v
+-------------------------------------------------------------------------+
|                   ESP32 EDGE CPS CONTROLLER (OFFLINE-CAPABLE)           |
|                                                                         |
|  +------------------+      +-------------------+     +---------------+  |
|  | Sensor Filtering | ---> |   Parking FSM     | --> | Local Display |  |
|  |  & Debouncing    |      | (4 Slots + Count) |     |  Controller   |  |
|  +------------------+      +-------------------+     +---------------+  |
|           |                          |                                  |
|           v                          v                                  |
|  +------------------+      +-------------------+                        |
|  | Fault Detection  | ---> | CPS Safety        |                        |
|  | & Diagnostics    |      | Verifier (Guards) |                        |
|  +------------------+      +-------------------+                        |
|                                      |                                  |
|                                      v                                  |
|                            +-------------------+                        |
|                            |     Gate FSM      |                        |
|                            | (Servo Barrier)   |                        |
|                            +-------------------+                        |
+-------------------------------------------------------------------------+
                                      |
                                      v
+-------------------------------------------------------------------------+
|                    PHYSICAL / SIMULATED PLANT                           |
|  [Slot 1..4 Sensors]  [Entry/Exit Sensors]  [Servo Gate]  [LCD / OLED]  |
+-------------------------------------------------------------------------+
```

---

## 2. Confirmed & Approved Architectural Decisions

1. **Offline-First Edge Autonomy:** Core safety logic remains local on the ESP32 and must not depend on the Dashboard. Wi-Fi/MQTT is strictly non-blocking and supervisory.
2. **Separated Finite-State Machines (Defined in `cps/`):**
   - **Parking Controller** manages slot occupancy and aggregate states: `EMPTY`, `PARTIALLY_OCCUPIED`, `FULL`, `FAULT`.
   - **Gate Controller** manages the shared reversible Servo barrier lifecycle: `CLOSED`, `OPENING`, `OPEN`, `CLOSING`, `BLOCKED`, `EMERGENCY`, `FAULT`.
3. **CPS Safety Verification & Latched Faults:** Critical faults deny new entry and stop gate motion; obstacles during closing stop or reopen the gate; Emergency Stop immediately disables gate motion; faults remain latched until an explicit safe reset.
4. **Browser-to-MQTT Bridge:** Implemented in `dashboard/src/server.js` + `dashboard/src/mqttClient.js` using Node.js `http` + Server-Sent Events (SSE) + `mqtt` package, serving plain HTML/CSS/JS UI.
5. **Repository Layout:**
   - `docs/` — Requirements, architecture, BOM, assumptions, roadmap, and software integration contract.
   - `cps/` — Documented Parking FSM, Gate FSM, composition, safety properties, and timing model.
   - `mqtt/` — MQTT topic specification (`mqtt/topics.md`) and JSON payload contract (`mqtt/json-contract.md`).
   - `dashboard/` — Plain HTML/CSS/JS + Node.js MQTT Web Dashboard.
   - `simulations/` — Mock MQTT simulator (`simulator.js`) and CPS scenario specifications (`cps-scenarios.md`).
   - `tests/` — MQTT and CPS test plans.
   - `firmware/` — ESP32 Arduino IDE firmware (reserved for firmware implementation phase).

---

## 3. Core Subsystems (Aligned with `cps/` & `mqtt/`)

### 3.1 Parking Controller (`cps/parking-fsm.md`)
- **Inputs:** Filtered/debounced HC-SR04 slot sensors `S1..S4`, sensor health/stale flags, counter-mismatch checks, Reset button/command.
- **Aggregate States:** `EMPTY` (`occupied == 0`), `PARTIALLY_OCCUPIED` (`1 <= occupied <= 3`), `FULL` (`occupied == 4`), `FAULT` (critical sensor/counter fault, latched until explicit safe reset).

### 3.2 Gate Controller (`cps/gate-fsm.md`)
- **Inputs:** Entry IR sensor, Exit IR sensor, `obstacle_detected`, Parking Controller `entry_allowed`, Emergency Stop button/command, Reset button/command, supervised Dashboard manual requests, non-blocking travel/dwell timers.
- **States:** `CLOSED`, `OPENING`, `OPEN`, `CLOSING`, `BLOCKED`, `EMERGENCY`, `FAULT`.

### 3.3 CPS Composition & Safety (`cps/composition.md`, `cps/safety-properties.md`)
- Priority order enforced every non-blocking tick: **Emergency Stop > Latched Fault > Anti-Crush Obstacle Guard > Capacity Guard (`occupied < 4`) > Normal Entry/Exit > Dashboard Requests**.
- Detailed formal/testable safety properties and preliminary timing assumptions are maintained in `cps/safety-properties.md` and `cps/timing-model.md`.

### 3.4 MQTT Communication Layer (`mqtt/topics.md`, `mqtt/json-contract.md`)

| Topic | Direction | Purpose |
| :--- | :--- | :--- |
| `parking/slots/{1..4}/state` | Controller / Sim -> Broker | Retained per-slot occupancy and fault status |
| `parking/occupancy/state` | Controller / Sim -> Broker | Retained `totalSlots`, `occupiedCount`, `availableCount`, `lotState` |
| `parking/gate/state` | Controller / Sim -> Broker | Retained Gate FSM state, direction, angle, sensor/obstruction flags |
| `parking/system/state` | Controller / Sim -> Broker | Retained `ONLINE`/`OFFLINE` (LWT), mode, emergency status, uptime |
| `parking/telemetry` | Controller / Sim -> Broker | Non-retained cycle telemetry snapshot |
| `parking/alerts` | Controller / Sim -> Broker | Non-retained safety, fault, and operational event notifications |
| `parking/control/manual` | Dashboard -> Controller / Sim | Requested manual `OPEN` / `CLOSE` (validated by local safety rules) |
| `parking/control/emergency` | Dashboard -> Controller / Sim | Emergency hold `ACTIVATE` / `RELEASE` |
| `parking/control/reset` | Dashboard -> Controller / Sim | Explicit fault reset request (`RESET_FAULTS`) |

---

## 4. Preliminary Assumptions & Open Decisions

- **Preliminary Assumptions:** Configurable timing model constants (`cps/timing-model.md`), HC-SR04 echo level-shifting, IR active polarity, and simulation-before-hardware workflow.
- **Decisions Still Requiring Approval:** Exact ESP32 GPIO pinout, obstacle auto-reclose vs. manual wait after `BLOCKED`, HC-SR04 distance thresholds, and boot stabilization behavior with cars already parked.
