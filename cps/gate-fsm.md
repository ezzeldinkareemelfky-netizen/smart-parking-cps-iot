# Gate Controller FSM Specification

> **Artifact Type:** Documented Model (not yet formally verified by a model checker)  
> **Hardware Model:** One (1) shared reversible Servo barrier + two (2) IR sensors around the gate area + Emergency Stop button + Reset button

---

## 1. States

| State | Meaning | Servo Output | MQTT `parking/gate/state` Projection |
| :--- | :--- | :--- | :--- |
| **`CLOSED`** | Barrier down, idle, safe | Hold `0 deg` (`DOWN`) | `state: "CLOSED"` |
| **`OPENING`** | Barrier actively moving toward open position | Drive toward `90 deg` (`MOVING`) | `state: "OPENING"` |
| **`OPEN`** | Barrier fully raised; vehicle transiting or holding | Hold `90 deg` (`UP`) | `state: "OPEN"` |
| **`CLOSING`** | Barrier actively moving toward closed position | Drive toward `0 deg` (`MOVING`) | `state: "CLOSING"` |
| **`BLOCKED`** | Closing halted/reopened because `obstacle_detected == true` | Stop motion immediately / hold or reopen to `90 deg` | `state: "HOLD_OBSTRUCTED"`, `obstructed: true` |
| **`EMERGENCY`** | Physical Emergency Stop button or MQTT emergency hold active | **Servo PWM disabled immediately** (`servo_enabled = false`) | `state: "FAULT_SAFE"`, `system.emergencyActive: true` |
| **`FAULT`** | Gate timeout (`T_max_open`/`T_max_close`), gate IR fault, or critical system fault (latched) | **Servo motion stopped** (`servo_enabled = false`) | `state: "FAULT_SAFE"`, `system.mode: "FAULT"` |

---

## 2. State Variables

- `direction`: `"NONE"` | `"ENTRY"` | `"EXIT"` | `"MANUAL"`
- `barrier_angle`: `0..90` degrees (`0` = closed, `90` = open)
- `servo_enabled`: boolean (`false` in `EMERGENCY` and `FAULT`)
- `ir_entry`: debounced entry-side IR sensor (`bool`)
- `ir_exit`: debounced exit-side IR sensor (`bool`)
- `obstacle_detected`: `true` when gate zone IR check indicates vehicle/object in barrier sweep zone
- `emergency_latched`: boolean
- `fault_latched`: boolean
- `fault_code`: `"NONE"` | `"GATE_OPEN_TIMEOUT"` | `"GATE_CLOSE_TIMEOUT"` | `"GATE_IR_FAULT"` | `"PARKING_FAULT_INTERLOCK"`

---

## 3. Events

| Event | Trigger Source | Description |
| :--- | :--- | :--- |
| `EV_ENTRY_REQ` | Debounced Entry IR (`T_ir_debounce`) | Vehicle requests entry from outside |
| `EV_EXIT_REQ` | Debounced Exit IR (`T_ir_debounce`) | Vehicle requests exit from inside lot |
| `EV_MANUAL_OPEN_REQ` | Dashboard `parking/control/manual` (`OPEN`) | Operator requests gate open |
| `EV_MANUAL_CLOSE_REQ` | Dashboard `parking/control/manual` (`CLOSE`) | Operator requests gate close |
| `EV_OPEN_DONE` | Travel timer / target angle reached (`<= T_max_open`) | Servo reaches open angle (`90 deg`) |
| `EV_CLOSE_TRIGGER` | `EV_VEHICLE_CLEARED` + `T_open_hold` elapsed | Transit finished and gate zone clear |
| `EV_CLOSE_DONE` | Travel timer / target angle reached (`<= T_max_close`) | Servo reaches closed angle (`0 deg`) |
| `EV_OBSTACLE_DETECTED` | Gate IR obstruction within `T_obstacle_react` | Vehicle/object detected under or entering barrier path |
| `EV_OBSTACLE_CLEARED` | Gate IR clear for `T_ir_debounce` | Gate zone obstruction cleared |
| `EV_OPEN_TIMEOUT` | `T_max_open` expired in `OPENING` | Barrier failed to complete opening within max allowed time |
| `EV_CLOSE_TIMEOUT` | `T_max_close` expired in `CLOSING` | Barrier failed to complete closing within max allowed time |
| `EV_CRITICAL_FAULT` | Gate IR stale/contradictory fault or Parking `FAULT` | Critical CPS fault requiring gate halt |
| `EV_ESTOP_ASSERTED` | Physical E-Stop button or `parking/control/emergency ACTIVATE` | Immediate emergency stop |
| `EV_ESTOP_RELEASED` | Physical E-Stop released + `parking/control/emergency RELEASE` (or Reset) | Emergency condition cleared |
| `EV_RESET_CMD` | Physical Reset button or `parking/control/reset` | Explicit fault reset request |

---

## 4. Guards

- `G_no_emergency`: `!emergency_latched`
- `G_no_fault`: `!fault_latched && !parking_fault`
- `G_entry_safe`: `entry_allowed && !obstacle_detected && G_no_emergency && G_no_fault`
- `G_exit_safe`: `!obstacle_detected && G_no_emergency && G_no_fault` *(Note: exit is allowed when lot is `FULL` because freeing a slot relieves capacity, provided no critical gate fault or E-Stop is active)*
- `G_manual_open_safe`: `G_no_emergency && G_no_fault` *(Denied if `FAULT` or `EMERGENCY`; if `FULL`, manual entry open is denied unless explicit maintenance policy permits—default: denied when `parking_fault` or `EMERGENCY`)*
- `G_close_safe`: `!obstacle_detected && G_no_emergency && G_no_fault`
- `G_reset_safe`: `!emergency_latched && !obstacle_detected && gate_sensors_healthy && !parking_fault`

---

## 5. Transition Table

| Current State | Event | Guard | Next State | Action / Output |
| :--- | :--- | :--- | :--- | :--- |
| `Any` | `EV_ESTOP_ASSERTED` | `true` | `EMERGENCY` | `servo_enabled = false` immediately, `emergency_latched = true`, Emergency LED + buzzer, publish `FAULT_SAFE` + `CRITICAL` alert |
| `Any (not EMERGENCY)` | `EV_CRITICAL_FAULT` | `true` | `FAULT` | `servo_enabled = false`, `fault_latched = true`, Fault LED + buzzer, publish `FAULT_SAFE` + `CRITICAL` alert |
| `CLOSED` | `EV_ENTRY_REQ` | `G_entry_safe` | `OPENING` | `direction = ENTRY`, `servo_enabled = true`, drive to `90 deg`, start `T_max_open` |
| `CLOSED` | `EV_ENTRY_REQ` | `!entry_allowed` (Lot `FULL` or `FAULT`) | `CLOSED` | Reject entry; keep `0 deg`, buzzer/OLED `FULL` or `FAULT`, publish `LOT_FULL_DENIED` / `ENTRY_DENIED` |
| `CLOSED` | `EV_EXIT_REQ` | `G_exit_safe` | `OPENING` | `direction = EXIT`, `servo_enabled = true`, drive to `90 deg`, start `T_max_open` |
| `CLOSED` | `EV_MANUAL_OPEN_REQ` | `G_manual_open_safe && entry_allowed` | `OPENING` | `direction = MANUAL`, `servo_enabled = true`, drive to `90 deg`, start `T_max_open` |
| `OPENING` | `EV_OPEN_DONE` | `G_no_emergency && G_no_fault` | `OPEN` | Hold `90 deg`, start `T_open_hold`, publish `OPEN` |
| `OPENING` | `EV_OPEN_TIMEOUT` | `true` | `FAULT` | `servo_enabled = false`, `fault_code = GATE_OPEN_TIMEOUT`, `fault_latched = true`, publish `CRITICAL` alert |
| `OPEN` | `EV_CLOSE_TRIGGER` | `G_close_safe` | `CLOSING` | Drive to `0 deg`, start `T_max_close`, publish `CLOSING` |
| `OPEN` | `EV_MANUAL_CLOSE_REQ` | `G_close_safe` | `CLOSING` | Drive to `0 deg`, start `T_max_close`, publish `CLOSING` |
| `OPEN` | `EV_MANUAL_CLOSE_REQ` | `obstacle_detected` | `BLOCKED` | Block closure; stay safe (`90 deg`), emit `ANTI_CRUSH_HOLD` alert |
| `OPEN` | `EV_OBSTACLE_DETECTED` | `true` | `OPEN` | Keep `90 deg`, reset `T_open_hold` (anti-crush) |
| `CLOSING` | `EV_OBSTACLE_DETECTED` | `true` | `BLOCKED` *(or immediate reopen `OPENING`)* | Stop downward servo travel within `T_obstacle_react`; command reopen to `90 deg` if partially closed, emit `ANTI_CRUSH_BLOCK` alert |
| `CLOSING` | `EV_CLOSE_DONE` | `!obstacle_detected` | `CLOSED` | Hold `0 deg`, `direction = NONE`, publish `CLOSED` |
| `CLOSING` | `EV_CLOSE_TIMEOUT` | `true` | `FAULT` | `servo_enabled = false`, `fault_code = GATE_CLOSE_TIMEOUT`, `fault_latched = true`, publish `CRITICAL` alert |
| `BLOCKED` | `EV_OBSTACLE_CLEARED` | `G_close_safe && T_blocked_dwell_elapsed` | `OPEN` *(re-arm close)* or `CLOSING` | Transition to `OPEN` (`90 deg`) then `CLOSING` once clear delay expires |
| `EMERGENCY` | `EV_ESTOP_RELEASED` | `!fault_latched && !obstacle_detected && gate_sensors_healthy` | `CLOSED` *(safe return)* | Re-enable servo to `0 deg` only after explicit release and clear zone; publish `EMERGENCY_RELEASED` |
| `FAULT` | `EV_RESET_CMD` | `G_reset_safe` | `CLOSED` | Clear `fault_latched = false`, `direction = NONE`, return to safe `CLOSED`, publish `FAULT_RESET` |
| `FAULT` | `EV_RESET_CMD` | `!G_reset_safe` | `FAULT` | Reject reset; keep `servo_enabled = false`, emit `RESET_REJECTED` warning |

---

## 6. Outputs & Timers

### Outputs
- **Actuator:** Servo PWM (`0 deg` closed, `90 deg` open, PWM disabled / stopped in `EMERGENCY` & `FAULT`).
- **Local Hardware:** 0.96" I2C OLED gate state line, Status LEDs (`READY` / `BLOCKED` / `FAULT` / `EMERGENCY`), Active Buzzer on `EMERGENCY`, `FAULT`, `BLOCKED`, or denied entry.
- **MQTT Outputs:** `parking/gate/state`, `parking/system/state`, `parking/alerts`, `parking/telemetry`.

### Timers
- `T_ir_debounce`: Gate IR entry/exit/obstacle debounce filter.
- `T_max_open`: Watchdog upper bound on `OPENING` duration; expiry forces `FAULT`.
- `T_open_hold`: Minimum hold time in `OPEN` after vehicle clears IR zone before initiating `CLOSING`.
- `T_max_close`: Watchdog upper bound on `CLOSING` duration; expiry forces `FAULT`.
- `T_obstacle_react`: Maximum allowed latency from IR obstruction detection to halting/reopening servo motion.
- `T_blocked_dwell`: Dwell interval in `BLOCKED` after obstacle clears before re-entering `OPEN`/`CLOSING`.

---

## 7. Invalid Transitions (Explicitly Forbidden)

| Attempted Transition | Reason Invalid | Required Handling |
| :--- | :--- | :--- |
| `CLOSED -> OPENING` (Entry) when `occupied == 4` | Violates `SP-01` (No entry when full) | Remain `CLOSED`, emit `LOT_FULL_DENIED` |
| `OPEN -> CLOSING` or staying in `CLOSING` when `obstacle_detected == true` | Violates `SP-02` (Anti-crush) | Halt closure immediately -> `BLOCKED` / reopen `OPENING` |
| `EMERGENCY -> OPENING / OPEN / CLOSING` | Violates `SP-03` (No gate motion during emergency) | Remain `EMERGENCY` with `servo_enabled = false` |
| `FAULT -> OPENING` automatically (without `EV_RESET_CMD`) | Violates `SP-04` & `SP-06` (No auto-open; fault latched) | Remain `FAULT` until explicit safe reset |
| Any `parking/control/manual` transition bypassing `FAULT`, `EMERGENCY`, `FULL`, or `obstacle_detected` | Violates `SP-07` (Dashboard cannot bypass safety) | Reject command and publish warning alert |

---

## 8. Mermaid State Diagram

```mermaid
stateDiagram-v2
    [*] --> CLOSED
    CLOSED --> OPENING : "EV_ENTRY_REQ [G_entry_safe] / EV_EXIT_REQ [G_exit_safe]"
    OPENING --> OPEN : "EV_OPEN_DONE"
    OPENING --> FAULT : "EV_OPEN_TIMEOUT"
    OPEN --> CLOSING : "EV_CLOSE_TRIGGER [!obstacle_detected]"
    CLOSING --> CLOSED : "EV_CLOSE_DONE [!obstacle_detected]"
    CLOSING --> BLOCKED : "EV_OBSTACLE_DETECTED"
    CLOSING --> FAULT : "EV_CLOSE_TIMEOUT"
    BLOCKED --> OPEN : "EV_OBSTACLE_CLEARED [G_close_safe]"

    CLOSED --> EMERGENCY : "EV_ESTOP_ASSERTED"
    OPENING --> EMERGENCY : "EV_ESTOP_ASSERTED"
    OPEN --> EMERGENCY : "EV_ESTOP_ASSERTED"
    CLOSING --> EMERGENCY : "EV_ESTOP_ASSERTED"
    BLOCKED --> EMERGENCY : "EV_ESTOP_ASSERTED"
    FAULT --> EMERGENCY : "EV_ESTOP_ASSERTED"
    EMERGENCY --> CLOSED : "EV_ESTOP_RELEASED [safe]"

    CLOSED --> FAULT : "EV_CRITICAL_FAULT"
    OPENING --> FAULT : "EV_CRITICAL_FAULT"
    OPEN --> FAULT : "EV_CRITICAL_FAULT"
    BLOCKED --> FAULT : "EV_CRITICAL_FAULT"
    FAULT --> CLOSED : "EV_RESET_CMD [G_reset_safe]"
```
