# Parking Controller FSM Specification

> **Artifact Type:** Documented Model (not yet formally verified by a model checker)  
> **Capacity:** `CAPACITY = 4` (`Slot 1`, `Slot 2`, `Slot 3`, `Slot 4` monitored by 4x HC-SR04 ultrasonic sensors)

---

## 1. States

| State | Meaning | Entry Condition (`entry_allowed`) | MQTT `lotState` Projection |
| :--- | :--- | :---: | :--- |
| **`EMPTY`** | All 4 slots healthy and unoccupied (`occupied == 0`) | `true` | `"AVAILABLE"` (`occupiedCount: 0, availableCount: 4`) |
| **`PARTIALLY_OCCUPIED`** | At least 1 and fewer than 4 slots occupied (`1 <= occupied <= 3`), all healthy | `true` | `"AVAILABLE"` (`occupiedCount: 1..3, availableCount: 3..1`) |
| **`FULL`** | All 4 slots occupied (`occupied == 4`), all healthy | `false` | `"FULL"` (`occupiedCount: 4, availableCount: 0`) |
| **`FAULT`** | Critical slot-sensor fault, stale sensor timeout, or occupancy counter mismatch (latched) | `false` | `"DEGRADED"` (plus `parking/alerts`) |

---

## 2. State Variables

- `capacity`: constant `4`
- `occupied`: integer bounded to `0 <= occupied <= 4`
- `slot_occupied[1..4]`: debounced boolean occupancy per HC-SR04 sensor
- `slot_healthy[1..4]`: boolean health status per HC-SR04 sensor (`false` on timeout/out-of-range/stale)
- `fault_latched`: boolean (`true` while in `FAULT` until explicit safe reset)
- `fault_code`: `"NONE"` | `"SLOT_SENSOR_STALE"` | `"SLOT_SENSOR_INVALID"` | `"OCCUPANCY_MISMATCH"`

---

## 3. Events

| Event | Trigger Source | Description |
| :--- | :--- | :--- |
| `EV_BOOT_SYNC` | Startup stabilization timer (`T_boot_settle`) | Initial debounced scan of `S1..S4` completes after ESP32 boot/restart |
| `EV_SLOT_OCCUPIED(i)` | Debounced HC-SR04 `i` | Slot `i` transitions from free to occupied |
| `EV_SLOT_VACATED(i)` | Debounced HC-SR04 `i` | Slot `i` transitions from occupied to free |
| `EV_SENSOR_FAULT(i)` | Fault detector (`T_sensor_stale` or invalid echo) | HC-SR04 `i` exceeds `T_sensor_stale` or reports impossible/corrupt readings |
| `EV_COUNTER_MISMATCH` | Consistency check | Reconciled sensor sum `sum(slot_occupied)` disagrees with tracked `occupied` beyond `T_counter_reconcile`, or overflow/underflow attempted |
| `EV_RESET_CMD` | Physical Reset button or `parking/control/reset` | Explicit operator reset request |

---

## 4. Guards

- `G_sensors_healthy`: `forall i in 1..4: slot_healthy[i] == true`
- `G_count_zero`: `occupied == 0`
- `G_count_partial`: `1 <= occupied && occupied <= 3`
- `G_count_full`: `occupied == 4`
- `G_can_increment`: `occupied < capacity`
- `G_can_decrement`: `occupied > 0`
- `G_reset_safe`: `G_sensors_healthy && (sum(slot_occupied) == recomputed_occupied) && !gate_moving`

---

## 5. Transition Table

| Current State | Event | Guard | Next State | Action / Output |
| :--- | :--- | :--- | :--- | :--- |
| `(Boot)` | `EV_BOOT_SYNC` | `!G_sensors_healthy` | `FAULT` | Latch `fault_latched = true`, `entry_allowed = false`, buzzer/fault LED, publish `DEGRADED` + alert |
| `(Boot)` | `EV_BOOT_SYNC` | `G_sensors_healthy && sum == 0` | `EMPTY` | `occupied = 0`, `entry_allowed = true`, OLED/LED Ready, publish `parking/slots/*` & `parking/occupancy/state` |
| `(Boot)` | `EV_BOOT_SYNC` | `G_sensors_healthy && 1 <= sum <= 3` | `PARTIALLY_OCCUPIED` | `occupied = sum`, `entry_allowed = true`, publish retained slot & occupancy state |
| `(Boot)` | `EV_BOOT_SYNC` | `G_sensors_healthy && sum == 4` | `FULL` | `occupied = 4`, `entry_allowed = false`, Full LED, publish retained slot & occupancy state |
| `EMPTY` | `EV_SLOT_OCCUPIED(i)` | `G_can_increment && G_sensors_healthy` | `PARTIALLY_OCCUPIED` | `occupied = 1`, `entry_allowed = true`, update OLED & MQTT |
| `PARTIALLY_OCCUPIED` | `EV_SLOT_OCCUPIED(i)` | `occupied + 1 < 4 && G_sensors_healthy` | `PARTIALLY_OCCUPIED` | `occupied++`, `entry_allowed = true`, update OLED & MQTT |
| `PARTIALLY_OCCUPIED` | `EV_SLOT_OCCUPIED(i)` | `occupied + 1 == 4 && G_sensors_healthy` | `FULL` | `occupied = 4`, `entry_allowed = false`, Full LED, update OLED & MQTT |
| `PARTIALLY_OCCUPIED` | `EV_SLOT_VACATED(i)` | `occupied - 1 == 0 && G_sensors_healthy` | `EMPTY` | `occupied = 0`, `entry_allowed = true`, update OLED & MQTT |
| `PARTIALLY_OCCUPIED` | `EV_SLOT_VACATED(i)` | `occupied - 1 >= 1 && G_sensors_healthy` | `PARTIALLY_OCCUPIED` | `occupied--`, `entry_allowed = true`, update OLED & MQTT |
| `FULL` | `EV_SLOT_VACATED(i)` | `G_can_decrement && G_sensors_healthy` | `PARTIALLY_OCCUPIED` | `occupied = 3`, `entry_allowed = true`, clear Full LED, update OLED & MQTT |
| `EMPTY` / `PARTIALLY_OCCUPIED` / `FULL` | `EV_SENSOR_FAULT(i)` | `true` | `FAULT` | Latch `fault_latched = true`, `entry_allowed = false`, Fault LED + buzzer, publish `DEGRADED` + `CRITICAL` alert |
| `EMPTY` / `PARTIALLY_OCCUPIED` / `FULL` | `EV_COUNTER_MISMATCH` | `true` | `FAULT` | Latch `fault_latched = true`, `entry_allowed = false`, Fault LED + buzzer, publish `OCCUPANCY_MISMATCH` alert |
| `FAULT` | `EV_RESET_CMD` | `G_reset_safe` | `EMPTY` / `PARTIALLY_OCCUPIED` / `FULL` *(by live count)* | Clear `fault_latched = false`, recompute `occupied` from `slot_occupied[1..4]`, publish `FAULT_RESET` alert & updated states |
| `FAULT` | `EV_RESET_CMD` | `!G_reset_safe` | `FAULT` | Reject reset; keep `fault_latched = true`, emit `RESET_REJECTED` warning alert |

---

## 6. Outputs & Timers

### Outputs
- **Internal CPS Signals:** `entry_allowed` (`bool`), `parking_state` (`EMPTY | PARTIALLY_OCCUPIED | FULL | FAULT`), `occupied` (`0..4`), `parking_fault` (`bool`).
- **Local Hardware Outputs:** 0.96" I2C OLED slot map & count, Status LEDs (`READY`/`FULL`/`FAULT`), Active Buzzer pulse on transition to `FAULT` or denied entry.
- **MQTT Outputs (when connected):** `parking/slots/{1..4}/state`, `parking/occupancy/state`, `parking/alerts`.

### Timers
- `T_boot_settle`: Startup HC-SR04 stabilization window before `EV_BOOT_SYNC`.
- `T_slot_debounce`: Minimum consecutive consistent readings per slot before emitting `EV_SLOT_OCCUPIED` / `EV_SLOT_VACATED`.
- `T_sensor_stale`: Maximum elapsed time without a valid echo/sample from an HC-SR04 before raising `EV_SENSOR_FAULT(i)`.
- `T_counter_reconcile`: Grace window for expected gate-transit-to-slot-change correlation before flagging `EV_COUNTER_MISMATCH`.

*(Preliminary values are defined in [cps/timing-model.md](timing-model.md).)*

---

## 7. Invalid Transitions (Explicitly Forbidden)

| Attempted Transition / Condition | Reason Invalid | Required Handling |
| :--- | :--- | :--- |
| `FULL` + `EV_SLOT_OCCUPIED(i)` incrementing `occupied > 4` | Violates `0 <= occupied <= capacity` | Clamp count, raise `EV_COUNTER_MISMATCH` -> `FAULT` |
| `EMPTY` + `EV_SLOT_VACATED(i)` decrementing `occupied < 0` | Violates `0 <= occupied <= capacity` | Clamp to `0`, raise `EV_COUNTER_MISMATCH` -> `FAULT` |
| `FAULT -> EMPTY/PARTIALLY_OCCUPIED/FULL` without `EV_RESET_CMD` | Violates latched-fault policy | Stay in `FAULT` even if sensor signal temporarily recovers |
| `FAULT` + `EV_RESET_CMD` while `!G_reset_safe` | Unsafe reset while fault remains active | Stay in `FAULT`, emit `RESET_REJECTED` alert |

---

## 8. Mermaid State Diagram

```mermaid
stateDiagram-v2
    [*] --> EMPTY : "EV_BOOT_SYNC [sum == 0]"
    [*] --> PARTIALLY_OCCUPIED : "EV_BOOT_SYNC [1 <= sum <= 3]"
    [*] --> FULL : "EV_BOOT_SYNC [sum == 4]"
    [*] --> FAULT : "EV_BOOT_SYNC [sensor fault]"

    EMPTY --> PARTIALLY_OCCUPIED : "EV_SLOT_OCCUPIED [occupied < 4]"
    PARTIALLY_OCCUPIED --> PARTIALLY_OCCUPIED : "EV_SLOT_OCCUPIED / EV_SLOT_VACATED"
    PARTIALLY_OCCUPIED --> FULL : "EV_SLOT_OCCUPIED [occupied + 1 == 4]"
    PARTIALLY_OCCUPIED --> EMPTY : "EV_SLOT_VACATED [occupied - 1 == 0]"
    FULL --> PARTIALLY_OCCUPIED : "EV_SLOT_VACATED [occupied > 0]"

    EMPTY --> FAULT : "EV_SENSOR_FAULT / EV_COUNTER_MISMATCH"
    PARTIALLY_OCCUPIED --> FAULT : "EV_SENSOR_FAULT / EV_COUNTER_MISMATCH"
    FULL --> FAULT : "EV_SENSOR_FAULT / EV_COUNTER_MISMATCH"

    FAULT --> EMPTY : "EV_RESET_CMD [G_reset_safe && sum == 0]"
    FAULT --> PARTIALLY_OCCUPIED : "EV_RESET_CMD [G_reset_safe && 1..3]"
    FAULT --> FULL : "EV_RESET_CMD [G_reset_safe && sum == 4]"
```
