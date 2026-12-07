# CPS Timing Model & Preliminary Assumptions

> **Artifact Type:** Documented Timing Model  
> **Important Notice:** All numeric timing constants below are **configurable preliminary assumptions (`[ASSUMPTION]`)**, not physically calibrated constants. Final values must be tuned during hardware/servo bench testing in Arduino IDE `2.3.8`.

---

## 1. Timing Parameters Table

| Symbol | Parameter | Preliminary Value `[ASSUMPTION]` | Configurable Range | Role in CPS Safety & Control |
| :--- | :--- | :---: | :---: | :--- |
| `T_tick` | Main CPS non-blocking control loop period | `20 ms` (50 Hz) | `10–50 ms` | Deterministic sampling of IR, buttons, timers, and FSM evaluation without `delay()` |
| `T_ir_debounce` | Entry / exit / obstacle IR debounce interval | `100 ms` | `50–200 ms` | Rejects brief optical glitches while preserving fast entry/exit & obstacle response |
| `T_obstacle_react` | Maximum obstacle reaction time during closing | `<= 50 ms` | `20–100 ms` | Upper bound from confirmed IR obstruction to stopping/reopening servo PWM |
| `T_max_open` | Maximum gate opening time | `3000 ms` (3.0 s) | `2000–5000 ms` | Watchdog for `OPENING -> OPEN`; expiry triggers `GATE_OPEN_TIMEOUT` -> `FAULT` |
| `T_max_close` | Maximum gate closing time | `3000 ms` (3.0 s) | `2000–5000 ms` | Watchdog for `CLOSING -> CLOSED`; expiry triggers `GATE_CLOSE_TIMEOUT` -> `FAULT` |
| `T_open_hold` | Dwell time in `OPEN` after gate IR clears | `2000 ms` (2.0 s) | `1000–4000 ms` | Ensures vehicle clears barrier sweep arc before starting `CLOSING` |
| `T_blocked_dwell` | Post-obstacle clear wait in `BLOCKED` | `1500 ms` (1.5 s) | `1000–3000 ms` | Stabilizes gate zone before resuming `OPEN` / `CLOSING` after obstruction clears |
| `T_slot_sample` | HC-SR04 sequential slot polling interval | `100 ms` / slot (400 ms full scan) | `60–150 ms` / slot | Avoids acoustic crosstalk between the 4 ultrasonic sensors |
| `T_slot_debounce` | HC-SR04 slot state confirmation window | `800 ms` (2+ scans) | `400–1500 ms` | Prevents transient walking/noise echoes from toggling slot occupancy |
| `T_sensor_stale` | Sensor stale / unresponsive timeout | `5000 ms` (5.0 s) | `3000–10000 ms` | Triggers `EV_SENSOR_FAULT` if an HC-SR04 or IR health monitor stops producing valid readings |
| `T_boot_settle` | Startup sensor stabilization window on ESP32 boot | `1500 ms` (1.5 s) | `1000–3000 ms` | Allows initial HC-SR04 scans to settle when booting with cars already parked |
| `T_counter_reconcile` | Occupancy counter vs. slot sensor consistency window | `5000 ms` (5.0 s) | `2000–10000 ms` | Flags `OCCUPANCY_MISMATCH` if tracked `occupied` disagrees with sensor sum |

---

## 2. Timing Rules

1. **Zero Blocking `delay()`:** All timers use monotonic elapsed-time checks (`now_ms - start_ms >= T_x`) so Emergency Stop and obstacle checks are never delayed by servo movement or MQTT reconnects.
2. **Acoustic Separation (`HC-SR04`):** Only one HC-SR04 triggers at a time (`T_slot_sample = 100 ms` per sensor -> `400 ms` full 4-slot sweep) to prevent ultrasonic cross-interference.
3. **Obstacle Reaction vs. Debounce:** During `CLOSING`, an obstacle IR assertion triggers immediate halt (`<= T_obstacle_react`) rather than waiting for long slot debouncing.
4. **Watchdog Margin:** `T_max_open` and `T_max_close` (`3000 ms` assumed) must be set strictly greater than nominal physical servo sweep duration (~`800–1500 ms`) to avoid false timeouts while still catching jammed barriers.

---

## 3. Mermaid Timing Sequence Diagram (Entry & Obstacle Reopen)

```mermaid
sequenceDiagram
    autonumber
    participant IR as Gate IR Sensors
    participant Gate as Gate Controller
    participant Servo as Servo Barrier
    participant HC as 4x HC-SR04 Slots
    participant Park as Parking Controller

    Note over IR,Park: Non-blocking control tick T_tick = 20 ms [ASSUMPTION]
    IR->>Gate: Entry IR active for T_ir_debounce (100 ms)
    Gate->>Park: Check entry_allowed (occupied < 4)
    Park-->>Gate: entry_allowed = true
    Gate->>Servo: OPENING (0 -> 90 deg, start T_max_open = 3000 ms)
    Servo-->>Gate: Angle 90 deg reached -> OPEN
    Note over Gate: Wait vehicle clear + T_open_hold (2000 ms)
    Gate->>Servo: CLOSING (90 -> 0 deg, start T_max_close = 3000 ms)
    IR->>Gate: Obstacle detected during CLOSING!
    Gate->>Servo: Stop/Reopen within T_obstacle_react (<= 50 ms) -> BLOCKED
    IR->>Gate: Obstacle cleared + T_blocked_dwell (1500 ms)
    Gate->>Servo: Resume CLOSING -> CLOSED (0 deg)
    HC->>Park: Slot 1 confirms occupied (T_slot_debounce = 800 ms)
    Park-->>Park: EMPTY -> PARTIALLY_OCCUPIED (occupied = 1)
```
