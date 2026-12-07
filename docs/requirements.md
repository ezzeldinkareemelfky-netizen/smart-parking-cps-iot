# System Requirements — Smart Parking IoT + CPS Safety Controller

> **Stage:** Updated for CPS Software Core  
> **Scope:** IoT-Enabled Smart Parking System with a Cyber-Physical System (CPS) Safety Controller.

---

## 1. Decision Classification Legend

Every requirement and design item in this project is categorized into one of three states:

- **Confirmed Decisions:** Explicitly approved by the project owner or verified in the development environment.
- **Preliminary Assumptions:** Working engineering assumptions used for Phase 0 planning; subject to revision and physical hardware verification.
- **Decisions Requiring Approval:** Open choices that must be confirmed before Phase 1 / implementation begins.

---

## 2. Confirmed System Scope & Capabilities

1. **Parking Capacity:** Four (4) individually monitored parking slots (`Slot 1`–`Slot 4`).
2. **Microcontroller Unit (MCU):** ESP32-based controller.
3. **Entry & Exit Detection:** Automated vehicle presence detection at entry and exit zones.
4. **Automatic Barrier Actuation:** Servo-actuated physical barrier gate.
5. **Local Display:** On-site human-readable status display showing availability, gate state, and fault/offline status.
6. **MQTT Telemetry & Control:** Bidirectional MQTT communication with the local Eclipse Mosquitto broker (`127.0.0.1:1883` during development).
7. **Web Dashboard:** Plain HTML/CSS/JavaScript Dashboard with Node.js backend for real-time monitoring, telemetry visualization, fault/safety alert display, and supervised command requests.
8. **Parking Finite-State Machine (Parking Controller):** Deterministic tracking of 4 slots and aggregate states (`EMPTY`, `PARTIALLY_OCCUPIED`, `FULL`, `FAULT`).
9. **Gate Finite-State Machine (Gate Controller):** Deterministic, non-blocking barrier lifecycle (`CLOSED`, `OPENING`, `OPEN`, `CLOSING`, `BLOCKED`, `EMERGENCY`, `FAULT`) for one shared reversible Servo barrier.
10. **Local CPS Safety & Physical I/O:** Local safety verification independent of the Dashboard, 0.96-inch I2C OLED display, status LEDs, active buzzer, physical Emergency Stop button, and physical Reset button.
11. **Fault Detection & Latched Recovery:** Detection of sensor anomalies, gate timeouts, and occupancy mismatches; critical faults deny new entry, stop gate motion, and remain latched until an explicit safe reset.
12. **Offline Local Operation:** Full autonomous parking, gate control, local display, and safety enforcement even when Wi-Fi or the MQTT broker is unavailable.
13. **Hardware Sensing & Actuation (Approved Preliminary):** Four HC-SR04 ultrasonic sensors for parking slots, two IR sensors around the gate area for entry/exit detection, and one shared reversible Servo barrier powered from an external regulated 5V supply with common `GND`.
14. **Toolchain Split (Confirmed):**
    - **Antigravity:** Project planning, documentation, CPS modeling, firmware source-code editing, dashboard development, MQTT testing, simulation, and test planning.
    - **Arduino IDE `2.3.8`:** `esp32:esp32` (`4.0.0`) installed; used for Arduino libraries (when needed), compiling firmware, uploading to ESP32, and Serial Monitor testing.
    - **PlatformIO:** Explicitly excluded (not installed).

---

## 3. Functional Requirements (FR)

### 3.1 Confirmed Functional Requirements

| ID | Requirement | Category | Status |
| :--- | :--- | :--- | :--- |
| FR-01 | Monitor occupancy status of 4 individual parking slots continuously without blocking control execution. | Sensing / Parking FSM | Confirmed |
| FR-02 | Detect vehicles requesting entry and vehicles exiting the parking area. | Entry/Exit Detection | Confirmed |
| FR-03 | Deny entry (keep barrier closed and indicate `FULL`) when all 4 slots are occupied or in unusable fault states. | Parking / Gate FSM | Confirmed |
| FR-04 | Actuate the servo barrier smoothly and deterministically via the Gate FSM. | Actuation | Confirmed |
| FR-05 | Display free slot count, per-slot occupancy summary, gate status, and system mode (`ONLINE`/`OFFLINE`/`FAULT`) on a local display. | Local UI | Confirmed |
| FR-06 | Publish slot occupancy, gate state, safety verification events, heartbeat, and fault alerts over MQTT when connected. | IoT / MQTT | Confirmed |
| FR-07 | Provide a Web Dashboard that reflects live state, historical/event logs, fault indicators, and supervised operator commands. | Web Dashboard | Confirmed |
| FR-08 | Continue operating safely and autonomously (entry/exit, slot counting, local display, safety checks) when Wi-Fi or MQTT is offline. | Offline CPS Operation | Confirmed |

### 3.2 Approved Preliminary Functional Decisions & Remaining Assumptions

| ID | Decision / Assumption | Status / Impact |
| :--- | :--- | :--- |
| FR-D1 | Single shared reversible Servo barrier for both entry and exit, paired with two IR sensors around the gate area. | Approved Preliminary (See `cps/gate-fsm.md`) |
| FR-D2 | Remote dashboard commands (`parking/control/*`) are treated as *requests* validated by local ESP32 CPS safety guards and cannot bypass local safety rules. | Approved Preliminary |
| FR-D3 | Physical Emergency Stop button immediately disables gate motion (`EMERGENCY`); physical Reset button (or safe remote reset request) clears latched faults only when safe preconditions hold. | Approved Preliminary |
| FR-D4 | Critical faults deny new entry and stop gate motion; obstacles detected during closing stop or reopen the gate (`BLOCKED` / `OPENING`). | Approved Preliminary |
| FR-A1 | Exact IR sensor active logic level and HC-SR04 distance thresholds are configurable software parameters pending physical bench calibration. | Preliminary Assumption |

---

## 4. Non-Functional & CPS Safety Requirements (NFR / SR)

### 4.1 Confirmed Safety & Engineering Principles

| ID | Requirement | Status |
| :--- | :--- | :--- |
| SR-01 | **Non-Blocking Execution:** Firmware control loops must use state machines and non-blocking timing (`millis()` / RTOS timers); blocking `delay()` calls must not be used in control paths. | Confirmed |
| SR-02 | **Anti-Crush / Anti-Closure Safety Invariant:** The barrier must never close while `obstacle_detected` is `true`; obstacles during closing must stop or reopen the gate (`BLOCKED` / `OPENING`). | Approved Preliminary |
| SR-03 | **Capacity Conservation Invariant:** Entry must not be granted when `occupied == capacity` (4), and `0 <= occupied <= capacity` must always hold. | Approved Preliminary |
| SR-04 | **Emergency & Fault Safety:** Emergency Stop immediately disables gate motion; critical faults deny new entry, stop gate motion, prevent automatic opening, and remain latched until explicit safe reset. | Approved Preliminary |
| SR-05 | **Offline Determinism & Independence:** Core safety logic remains local and never depends on the Dashboard; loss of MQTT/Wi-Fi must never stall local CPS control or display updates. | Approved Preliminary |
| SR-06 | **Simulation & Verification First:** CPS state transitions, safety invariants, and fault scenarios are documented in `cps/` and tested via simulation (`simulations/`) before hardware deployment. | Confirmed |

### 4.2 Preliminary Non-Functional Assumptions

| ID | Assumption | Value / Target (Tentative) |
| :--- | :--- | :--- |
| NFR-A1 | Control loop / FSM tick cadence | 20–50 ms (20–50 Hz) deterministic polling & debounce window |
| NFR-A2 | Sensor debounce window | 150–300 ms for slot sensors; 100–200 ms for gate zone sensors |
| NFR-A3 | Gate max travel / clear timeout | Configurable (tentatively 3–5 s travel, 10–15 s passage timeout before stuck-vehicle/sensor fault) |
| NFR-A4 | MQTT telemetry latency (local LAN) | < 500 ms end-to-end when broker is reachable |

---

## 5. Decisions Still Requiring Approval

1. **Exact ESP32 Board Variant & GPIO Pinout:** Board pin count (30-pin vs. 38-pin) and final GPIO assignment (including dedicated vs. shared HC-SR04 `TRIG` lines).
2. **Obstacle Recovery Timeout:** Whether clearing an obstacle after `BLOCKED` automatically re-attempts closing after a dwell delay or waits for explicit clear/timeout.
3. **Timing & Sensor Calibration Constants:** Final tuning of values documented as assumptions in `cps/timing-model.md` (max open/close time, debounce, obstacle reaction time, sensor stale timeout) and HC-SR04 distance thresholds.
4. **Boot-with-Occupied-Slots Policy:** Confirmation of startup sensor stabilization window when cars are already parked during an ESP32 restart.
