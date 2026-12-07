# Project Roadmap — Smart Parking IoT + CPS Safety Controller

> **Current Position:** **CPS Software Core** (Phase 0 & MQTT Foundation complete; ESP32 firmware not started)  
> **Rule:** Each stage requires review/approval before advancing. No real ESP32 firmware or physical hardware wiring has been started.

---

## Phase Overview

| Phase | Name | Primary Workspace / Tool | Exit Criteria / Gate |
| :---: | :--- | :--- | :--- |
| **Phase 0** | **Project Setup & Initial Documentation** | Completed | Directory tree + 6 planning docs created and updated with approved preliminary decisions. |
| **Phase 1A** | **MQTT Foundation** | Completed | `mqtt/` contracts, `dashboard/` plain HTML/CSS/JS + Node.js app, `simulations/simulator.js`, Mosquitto (`127.0.0.1:1883`) verified. |
| **Phase 1B** | **CPS Software Core** | In Progress (Current) | `cps/` FSMs, composition, safety properties, timing model + `tests/cps-test-plan.md` + `simulations/cps-scenarios.md`. |
| **Phase 2** | **CPS Simulation & Automated Verification** | Next (Pending Approval) | Executable CPS simulation scenarios and automated unit/invariant tests in `simulations/` and `tests/`. |
| **Phase 3** | **ESP32 Firmware Architecture & Implementation** | Future | Non-blocking ESP32 firmware in `firmware/`, compiled via Arduino IDE `2.3.8` (`esp32:esp32 4.0.0` installed). |
| **Phase 4** | **Dashboard Refinement & Live End-to-End Sim** | Future | Align Dashboard & Simulator with full CPS states/faults and verify end-to-end in browser. |
| **Phase 5** | **Physical Hardware Bring-Up & Acceptance** | Future | Physical wiring, Arduino IDE upload, Serial Monitor calibration, and bench acceptance tests. |

---

## Detailed Phase Breakdown

### Phase 0 & Phase 1A — Setup, Docs & MQTT Foundation *(Completed)*
- Directory structure, initial documentation, `mqtt/` topic & JSON contracts, minimal plain HTML/CSS/JS + Node.js Dashboard, and Mock Simulator implemented.
- Mosquitto verified running on `127.0.0.1:1883`; `esp32:esp32 4.0.0` core installed in Arduino IDE `2.3.8`.

### Phase 1B — CPS Software Core *(Current)*
- Document Parking Controller FSM, Gate Controller FSM, controller composition, safety properties, timing model (`cps/`), CPS test plan (`tests/cps-test-plan.md`), and CPS fault/edge scenarios (`simulations/cps-scenarios.md`).
- **Stop and wait for user approval** before moving to executable simulation tests or ESP32 firmware.

### Phase 2 — CPS Simulation & Automated Verification *(Future)*
- Implement deterministic simulation of lot occupancy, vehicle arrivals/exits, gate travel timing, and fault scenarios in `simulations/`.
- Implement automated unit/invariant tests in `tests/` verifying anti-crush, capacity conservation, timeout handling, and offline resilience.

### Phase 3 — ESP32 Firmware Development & Compilation *(Future)*
- Implement modular, non-blocking firmware under `firmware/` (strictly zero `delay()` in control loops), split into HAL drivers, FSMs, Safety Verifier, Fault Detector, Display, and MQTT client.
- Compile and verify using Arduino IDE `2.3.8` (with required ESP32 board core and libraries installed via Arduino IDE).

### Phase 4 — Web Dashboard & End-to-End MQTT Testing *(Future)*
- Implement `dashboard/` web UI and MQTT integration.
- Test full MQTT round-trips (`mosquitto_pub`/`mosquitto_sub`, simulator, and dashboard), including broker disconnect/reconnect recovery.

### Phase 5 — Physical Hardware Bring-Up & Acceptance Testing *(Future)*
- Connect ESP32 and verified peripherals (external 5V servo supply, sensors, local display).
- Upload firmware via Arduino IDE `2.3.8`, inspect diagnostics on Serial Monitor, calibrate thresholds, and execute full acceptance checklist (normal operation, full lot rejection, obstruction anti-crush, sensor fault, Wi-Fi/broker loss offline operation).
