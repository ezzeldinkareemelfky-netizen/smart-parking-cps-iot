# CPS Safety Properties Specification

> **Artifact Type:** Documented Safety Invariants & Testable Acceptance Criteria  
> **Verification Notice:** These properties are documented specifications for simulation and bench testing. **No automated formal verification tool (such as UPPAAL or nuXmv) has been executed yet.**

---

## 1. Core Safety Properties

| ID | Property Name | Formal-Style Predicate (Invariant / Temporal Rule) | Testable Operational Requirement |
| :-: | :--- | :--- | :--- |
| **SP-01** | **No Entry When Full** | `G( (occupied == capacity) => !(GateState == CLOSED -> OPENING with direction == ENTRY) )` | When `occupied == 4` (`ParkingState == FULL`), an entry IR trigger or manual open-for-entry request must keep `GateState == CLOSED` (exit remains allowed). |
| **SP-02** | **No Gate Closing While Obstructed** | `G( obstacle_detected => (GateState != CLOSING) )` | While `obstacle_detected == true`, the gate must never enter or remain in `CLOSING`; if an obstacle appears during `CLOSING`, motion must stop or reopen (`BLOCKED` / `OPENING`) within `T_obstacle_react`. |
| **SP-03** | **No Gate Motion During Emergency** | `G( (GateState == EMERGENCY) => (servo_enabled == false && GateState' in {EMERGENCY, CLOSED_AFTER_SAFE_RELEASE}) )` | Asserting Emergency Stop immediately disables servo motion (`servo_enabled == false`); all entry/exit/manual open/close requests are ignored while `EMERGENCY` is active. |
| **SP-04** | **No Automatic Opening After Critical Fault** | `G( (GateState == FAULT \|\| ParkingState == FAULT) => !(GateState -> OPENING without explicit EV_RESET_CMD && G_reset_safe) )` | After any critical fault (sensor fault, gate timeout, occupancy mismatch), the gate must never reopen automatically on sensor triggers or sensor self-recovery alone. |
| **SP-05** | **Gate Timeout Leads to FAULT** | `G( (GateState == OPENING && elapsed > T_max_open) \|\| (GateState == CLOSING && elapsed > T_max_close) => F(GateState == FAULT) )` | Exceeding `T_max_open` during `OPENING` or `T_max_close` during `CLOSING` must immediately transition Gate Controller to `FAULT` and stop servo drive. |
| **SP-06** | **Fault Latched Until Explicit Safe Reset** | `G( fault_latched => (fault_latched U (EV_RESET_CMD && G_reset_safe)) )` | Once `FAULT` is entered, `fault_latched` stays `true` across sensor recovery, MQTT reconnects, and denied commands until an explicit Reset button press or `parking/control/reset` arrives **and** safe reset preconditions hold. |
| **SP-07** | **Dashboard Cannot Bypass Local Safety** | `G( cmd_from_dashboard => (executed(cmd) => local_safety_guards_hold(cmd)) )` | Manual commands on `parking/control/manual` are advisory requests; if `FAULT`, `EMERGENCY`, `FULL` (for entry), or `obstacle_detected` (for close) is active, the ESP32 rejects the command and emits an alert. |
| **SP-08** | **Bounded Occupancy Invariant** | `G( 0 <= occupied && occupied <= capacity )` *(where `capacity = 4`)* | `occupied` can never underflow below `0` or overflow above `4`; any inconsistent transition attempt triggers `OCCUPANCY_MISMATCH` -> `FAULT` rather than corrupting the counter. |

---

## 2. Supporting Liveness & Autonomy Properties (Local CPS)

- **SP-09 (Offline Safety Preservation):** `G( !mqtt_connected => (SP-01..SP-08 still hold) )` — Loss of Wi-Fi or Mosquitto connectivity (`127.0.0.1:1883`) must never disable local entry/exit handling, anti-crush protection, OLED updates, Emergency Stop, or fault latching.
- **SP-10 (Safe Boot Initialization):** On ESP32 restart while vehicles are already parked, `ParkingController` must wait `T_boot_settle` for debounced HC-SR04 readings to initialize `occupied` accurately (`0..4`) while keeping `GateController` in `CLOSED` (unless E-Stop is active).

---

## 3. Mapping to Tests

Each property `SP-01`–`SP-10` maps directly to scenarios in [simulations/cps-scenarios.md](../simulations/cps-scenarios.md) and verification cases in [tests/cps-test-plan.md](../tests/cps-test-plan.md).
