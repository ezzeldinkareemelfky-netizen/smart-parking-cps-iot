# Project Assumptions & Decision Register

> **Phase:** Updated for CPS Software Core  
> This document tracks **Confirmed Decisions**, **Approved Preliminary Decisions**, **Preliminary Assumptions**, and **Decisions Requiring Approval** across tooling, software, CPS safety, and hardware.

---

## 1. Confirmed Decisions

### 1.1 Environment & Toolchain (Verified on Windows)
- **Operating System:** Windows (PowerShell 5.1, `winget v1.29.380`).
- **Installed & Verified Tools:**
  - Git `2.56.0.windows.1`
  - Node.js `v22.20.0` and npm `10.9.3`
  - Python `3.11.9` (`python`) and `3.13.2` (`py`)
  - Visual Studio Code `1.139.1`
  - Arduino IDE `2.3.8` with **`esp32:esp32` (`4.0.0`)** board package installed (plus `arduino:avr 1.8.8`)
  - **Eclipse Mosquitto** installed at `C:\Program Files\mosquitto` and running on `127.0.0.1:1883` during development
- **Role Assignment:**
  - **Antigravity:** Project planning, documentation, CPS modeling, firmware source-code editing, dashboard development, MQTT testing, simulation, and test planning.
  - **Arduino IDE `2.3.8`:** Installing required Arduino libraries (when needed), compiling ESP32 firmware, uploading to the ESP32, and Serial Monitor testing.
- **Explicitly Excluded:**
  - PlatformIO (not installed, and official `platformio.platformio-ide` is unavailable on Antigravity's Open VSX gallery; unofficial forks are excluded).
- **Current Hardware Status:**
  - No physical ESP32 or peripheral hardware is connected or assumed to be verified yet; development proceeds simulation- and software-first until hardware bring-up.

### 1.2 Confirmed Project Scope & Engineering Constraints
- **System Title:** IoT-Enabled Smart Parking System with a CPS-Based Safety Controller.
- **Core Components:** 4 parking slots, ESP32, entry/exit detection, automatic servo barrier, local display, MQTT communication, Web Dashboard, Parking FSM, Gate FSM, Safety Verification, Fault Detection, and Offline Local Operation.
- **Coding Discipline:** Non-blocking execution only; no `delay()` in control paths.
- **Phase 0 Boundaries:** No complete firmware, no dashboard implementation, no additional package installs, no permanent hardware changes, no physical ESP32 connection/upload, and no progression into Phase 1 until approved.

### 1.3 Approved Preliminary System & Hardware Decisions
1. Four (4) parking slots (`Slot 1`–`Slot 4`).
2. One shared reversible Servo barrier for both entry and exit.
3. Four (4) HC-SR04 ultrasonic sensors for parking slot occupancy detection.
4. Two (2) IR sensors around the gate area for entry/exit detection (and gate zone safety checks).
5. 0.96-inch I2C OLED display (`SSD1306`) for local on-site status.
6. Local human-interface/safety peripherals: status LEDs, active buzzer, physical Emergency Stop button, and physical Reset button.
7. External regulated 5V power supply for the Servo with common `GND` to the ESP32.
8. Local Mosquitto broker at `127.0.0.1:1883` during development.
9. Plain HTML/CSS/JavaScript Dashboard with Node.js backend (`dashboard/`).
10. Core safety logic remains local on the ESP32 and must not depend on the Dashboard.
11. Critical faults deny new entry and stop gate motion.
12. Obstacle detection during closing must stop or reopen the gate.
13. Emergency Stop immediately disables gate motion.
14. Faults remain latched until an explicit safe reset.

---

## 2. Preliminary Assumptions (Subject to Tuning & Verification)

| ID | Area | Preliminary Assumption | Rationale / Risk if Changed |
| :--- | :--- | :--- | :--- |
| A-01 | Hardware Inventory | No real hardware is currently connected; CPS models and simulations validate logic prior to physical ESP32 bring-up. | Prevents blocking software/CPS validation before bench assembly. |
| A-02 | HC-SR04 Interfacing | 4x HC-SR04 sensors operate at 5V VCC and require 3.3V-safe voltage dividers/level shifters on each `ECHO` line to protect ESP32 GPIOs. | Direct 5V ECHO into 3.3V ESP32 GPIO risks hardware damage. |
| A-03 | IR Sensor Polarity | Gate IR obstacle modules are assumed active-LOW or configurable per driver; exact active polarity and mounting geometry will be calibrated during hardware testing. | Software driver parameterizes polarity without changing FSM logic. |
| A-04 | Timing Constants | All FSM timing thresholds (max open/close times, debounce, obstacle reaction time, sensor stale timeout) in `cps/timing-model.md` are configurable preliminary assumptions. | Requires calibration once physical servo speed and sensor noise are measured. |
| A-05 | Remote Command Authority | Dashboard `parking/control/*` commands are advisory requests checked by local ESP32 CPS safety guards; safety invariants cannot be bypassed remotely. | Core CPS safety guarantee. |
| A-06 | Offline Synchronization | When MQTT reconnects after an offline period, the ESP32 publishes authoritative retained slot, occupancy, gate, and system states. | Ensures Dashboard converges to physical state after reconnect. |
| A-07 | Verification Scope | Current CPS artifacts in `cps/` are **documented models** and `simulations/cps-scenarios.md` defines **simulation test scenarios**; automated **formal verification** (e.g., UPPAAL/nuXmv) has not been executed. | Keeps verification claims strictly accurate. |

---

## 3. Decisions Still Requiring Approval

1. **Exact ESP32 Board Variant & GPIO Pinout:** Which exact 30-pin or 38-pin ESP32 DevKit board is used, and final GPIO pin assignments (including whether HC-SR04 `TRIG` pins are individual or shared/multiplexed).
2. **Obstacle Recovery Behavior:** During `CLOSING`, when an obstacle clears after transitioning to `BLOCKED` or reopening to `OPEN`, should the gate automatically attempt re-closing after a hold delay or wait for clear + timeout?
3. **HC-SR04 Occupancy Thresholds & Hysteresis:** Distance threshold (cm) defining occupied vs. free, plus out-of-range / zero-echo thresholds for sensor fault classification.
4. **Power-Loss / Boot Recovery Policy:** On ESP32 restart while cars are already parked in slots, confirm whether Boot FSM initializes `occupied` directly from stable HC-SR04 slot readings and keeps the gate `CLOSED` (safe default) until sensors settle.
5. **Local Network Security & Deployment:** Whether Mosquitto stays unauthenticated on `127.0.0.1:1883` only during dev and adds LAN credentials/binding when the physical ESP32 joins Wi-Fi.
