# CPS Safety & Controller Test Plan

> **Artifact Type:** Documented Verification Plan  
> **Scope:** Tests for the Parking Controller FSM, Gate Controller FSM, CPS Composition, Safety Properties (`SP-01`–`SP-10`), and Timing Model.  
> **Assurance Boundary:** This plan specifies **simulation tests** and **future hardware bench tests**. Automated **formal verification** (e.g., UPPAAL / nuXmv) has **not** been performed and is not claimed.

---

## 1. Test Levels

1. **Level 1 — Model-Based Simulation Tests *(Next Implementation Target)*:** Pure-software deterministic tick runner executing the 12 scenarios in [simulations/cps-scenarios.md](../simulations/cps-scenarios.md) with injected faults, mock timers, and assertion checks against `SP-01`–`SP-10`.
2. **Level 2 — MQTT + Dashboard Integration Tests:** Extended simulator publishing CPS state projections to Mosquitto (`127.0.0.1:1883`) while verifying Dashboard rendering and rejection of unsafe `parking/control/*` commands.
3. **Level 3 — ESP32 Bench / Hardware-in-the-Loop Tests *(Future, After Firmware & Wiring)*:** Physical tests compiled/uploaded via Arduino IDE `2.3.8` (`esp32:esp32 4.0.0`) using real HC-SR04 sensors, 2x IR sensors, external-5V Servo, 0.96" OLED, LEDs, buzzer, E-Stop, and Reset button.

---

## 2. CPS Test Cases Matrix

| Test ID | Scenario Ref | Target Properties | Setup / Stimulus | Pass / Fail Criteria |
| :-: | :--- | :--- | :--- | :--- |
| **CPS-T01** | `SCN-01` (Normal Entry) | `SP-01`, `SP-08` | Start `EMPTY` (`occupied=0`), trigger Entry IR -> open -> occupy Slot 1 -> close | Gate completes `CLOSED->OPENING->OPEN->CLOSING->CLOSED`; `occupied=1`; Parking=`PARTIALLY_OCCUPIED` |
| **CPS-T02** | `SCN-02` (Normal Exit) | `SP-08` | Start `PARTIALLY_OCCUPIED` (`occupied=1`), trigger Exit IR -> vacate Slot 1 -> close | Gate completes cycle; `occupied=0`; Parking=`EMPTY` |
| **CPS-T03** | `SCN-03` (Full Lot) | `SP-01`, `SP-08` | Set `occupied=4` (`FULL`), trigger Entry IR; then trigger Exit IR | Entry IR keeps Gate `CLOSED` & denies entry; Exit IR opens Gate `OPENING->OPEN` |
| **CPS-T04** | `SCN-04` (Obstacle During Closing) | `SP-02` | Drive Gate to `CLOSING`, assert `obstacle_detected=true`, then clear | Servo stops/reopens within `<= T_obstacle_react`; `GateState` never remains `CLOSING` while obstructed; transitions to `BLOCKED`/`OPEN` |
| **CPS-T05** | `SCN-05` (Emergency Stop) | `SP-03` | Assert E-Stop during `OPENING` and during `CLOSING`; send manual `OPEN` | Immediately enters `EMERGENCY`; `servo_enabled == false`; manual/entry/exit triggers ignored until safe release |
| **CPS-T06** | `SCN-06` (Gate Open Timeout) | `SP-04`, `SP-05`, `SP-06` | Trigger `OPENING`, withhold `EV_OPEN_DONE` past `T_max_open` | Gate enters `FAULT` (`GATE_OPEN_TIMEOUT`), disables servo, stays latched across sensor toggles |
| **CPS-T07** | `SCN-07` (Gate Close Timeout) | `SP-04`, `SP-05`, `SP-06` | Trigger `CLOSING`, withhold `EV_CLOSE_DONE` past `T_max_close` | Gate enters `FAULT` (`GATE_CLOSE_TIMEOUT`), disables servo, stays latched until explicit safe reset |
| **CPS-T08** | `SCN-08` (Sensor Fault) | `SP-04`, `SP-06` | Freeze `HC-SR04 #2` past `T_sensor_stale`, then restore healthy sensor without Reset | Enters `FAULT`, sets `entry_allowed=false`, remains latched after sensor recovery until `EV_RESET_CMD` with `G_reset_safe` |
| **CPS-T09** | `SCN-09` (MQTT Disconnect) | `SP-09` | Drop MQTT broker connection; run Entry, Obstacle, and E-Stop locally; reconnect | Zero loop stalls (`T_tick` maintained), all local safety rules hold offline, retained state syncs on reconnect |
| **CPS-T10** | `SCN-10` (Manual Cmd in Fault) | `SP-04`, `SP-06`, `SP-07` | Latch `FAULT`; send `parking/control/manual` `OPEN` & `CLOSE`; then send `reset` | Manual `OPEN`/`CLOSE` rejected with alert; `servo_enabled` stays `false`; safe `reset` returns to `CLOSED` |
| **CPS-T11** | `SCN-11` (Boot With Cars) | `SP-08`, `SP-10` | Boot controller with Slots 1 & 3 occupied | Gate holds `CLOSED`; after `T_boot_settle`, `occupied == 2` and Parking=`PARTIALLY_OCCUPIED` |
| **CPS-T12** | `SCN-12` (Counter Mismatch) | `SP-04`, `SP-06`, `SP-08` | Inject mismatch (`occupied != sum(slots)`) past `T_counter_reconcile` or attempt `occupied=5` / `-1` | `0 <= occupied <= 4` invariant never violated; enters `FAULT` (`OCCUPANCY_MISMATCH`) until explicit safe reset |

---

## 3. Execution Status

- **Current Status:** Documented test plan ready (`tests/cps-test-plan.md`).
- **Not Yet Run:** Automated CPS simulation test runner (`CPS-T01`–`CPS-T12`) and physical ESP32 hardware tests await user approval to proceed to the simulation implementation / firmware stages.
