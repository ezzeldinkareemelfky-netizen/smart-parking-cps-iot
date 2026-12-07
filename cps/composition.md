# CPS Controller Composition & Arbitration

> **Artifact Type:** Documented Model (not yet formally verified by a model checker)  
> **Scope:** Defines how the **Parking Controller**, **Gate Controller**, **Local I/O**, and **Supervisory MQTT Interface** compose deterministically inside the ESP32 edge controller.

---

## 1. Execution Model (Non-Blocking Tick Composition)

On every non-blocking control cycle (`T_tick`, no `delay()` calls):

1. **Sample & Filter Inputs:** Read debounced physical Emergency Stop, Reset button, 2x Gate IR sensors, and scheduled non-blocking HC-SR04 slot readings (`S1..S4`).
2. **Fault & Consistency Evaluation:** Check sensor stale timers (`T_sensor_stale`), invalid sensor ranges, gate travel watchdogs (`T_max_open`, `T_max_close`), and occupancy counter consistency.
3. **Update Parking Controller (`ParkingFSM`):** Evaluate `EMPTY | PARTIALLY_OCCUPIED | FULL | FAULT`, producing `entry_allowed`, `occupied`, `parking_fault`, and `parking_state`.
4. **Update Gate Controller (`GateFSM`):** Evaluate `CLOSED | OPENING | OPEN | CLOSING | BLOCKED | EMERGENCY | FAULT` using `entry_allowed`, `parking_fault`, `obstacle_detected`, E-Stop, timers, and validated Dashboard command requests.
5. **Drive Local Outputs:** Update Servo PWM (disabled when `EMERGENCY` or `FAULT`), 0.96" I2C OLED, status LEDs, and active buzzer.
6. **Non-Blocking MQTT Sync (Best-Effort):** If Wi-Fi + Mosquitto are connected, publish state changes and alerts; if disconnected, queue/retain latest state locally and continue steps 1–5 without blocking.

---

## 2. Priority Hierarchy

When multiple events occur in the same tick, the composition enforces strict safety precedence:

1. **Priority 1 — Emergency Stop (`EMERGENCY`):** Physical E-Stop button or `parking/control/emergency ACTIVATE` overrides all other states and immediately disables Servo PWM.
2. **Priority 2 — Latched Critical Fault (`FAULT`):** Any critical Parking or Gate fault stops gate motion, sets `entry_allowed = false`, and stays latched until explicit safe reset.
3. **Priority 3 — Anti-Crush Obstacle Guard (`BLOCKED` / `OPEN`):** `obstacle_detected == true` immediately aborts `CLOSING` and blocks all close commands.
4. **Priority 4 — Parking Capacity Guard (`FULL`):** `occupied == 4` sets `entry_allowed = false`, blocking new entries while still permitting safe exits.
5. **Priority 5 — Local Autonomous Entry / Exit:** Validated IR requests drive the shared Servo barrier without requiring Dashboard or MQTT connectivity.
6. **Priority 6 — Supervisory Dashboard Requests (`parking/control/*`):** Treated strictly as requests; rejected with a warning alert if they violate Priorities 1–4.

---

## 3. Inter-Controller Signal Interface

| Signal | Producer | Consumer | Semantics |
| :--- | :--- | :--- | :--- |
| `parking_state` | Parking Controller | Gate Controller, OLED, MQTT | `EMPTY`, `PARTIALLY_OCCUPIED`, `FULL`, `FAULT` |
| `occupied` | Parking Controller | Gate Controller, OLED, MQTT | Integer `0 <= occupied <= 4` |
| `entry_allowed` | Parking Controller | Gate Controller | `true` iff `parking_state in {EMPTY, PARTIALLY_OCCUPIED}` and `!parking_fault` |
| `parking_fault` | Parking Controller | Gate Controller | `true` when Parking Controller is in `FAULT`; forces Gate safety interlock |
| `gate_state` | Gate Controller | Parking Controller, OLED, MQTT | `CLOSED`, `OPENING`, `OPEN`, `CLOSING`, `BLOCKED`, `EMERGENCY`, `FAULT` |
| `gate_moving` | Gate Controller | Parking Controller | `true` during `OPENING` or `CLOSING`; blocks unsafe fault resets |
| `obstacle_detected` | Gate IR Filter | Gate Controller | `true` if either gate IR indicates an obstruction in the barrier zone |
| `emergency_active` | Safety Interlock | Gate Controller, OLED, MQTT | `true` while Emergency Stop is asserted |
| `reset_request` | Reset Button / MQTT | Parking & Gate Controllers | Triggers synchronized safe reset check (`G_reset_safe`) |

---

## 4. Alignment with Existing MQTT Contract (`mqtt/json-contract.md`)

To preserve full compatibility with the existing Dashboard and Mock Simulator:

| CPS Internal State | Existing MQTT Contract Projection |
| :--- | :--- |
| Parking `EMPTY` / `PARTIALLY_OCCUPIED` | `parking/occupancy/state` -> `lotState: "AVAILABLE"` (`occupiedCount: 0..3`) |
| Parking `FULL` | `parking/occupancy/state` -> `lotState: "FULL"` (`occupiedCount: 4, availableCount: 0`) |
| Parking `FAULT` | `parking/occupancy/state` -> `lotState: "DEGRADED"` + `parking/alerts` |
| Gate `CLOSED` / `OPENING` / `OPEN` / `CLOSING` | `parking/gate/state` -> `state: "CLOSED" | "OPENING" | "OPEN" | "CLOSING"` |
| Gate `BLOCKED` | `parking/gate/state` -> `state: "HOLD_OBSTRUCTED"`, `obstructed: true` |
| Gate `EMERGENCY` | `parking/gate/state` -> `state: "FAULT_SAFE"` + `parking/system/state` `emergencyActive: true, mode: "EMERGENCY"` |
| Gate `FAULT` | `parking/gate/state` -> `state: "FAULT_SAFE"` + `parking/system/state` `mode: "FAULT"` |

---

## 5. Composition Mermaid Diagram

```mermaid
flowchart TD
    subgraph Inputs["Physical & Network Inputs"]
        HC["4x HC-SR04 Slot Sensors"]
        IR["2x Gate IR Sensors"]
        BTN["E-Stop & Reset Buttons"]
        MQTT_IN["MQTT Commands (parking/control/*)"]
    end

    subgraph EdgeCPS["ESP32 Local CPS Core (Offline-Capable)"]
        FLT["Sensor Filtering, Debounce & Fault Detector"]
        PFSM["Parking Controller FSM\n(EMPTY | PARTIALLY_OCCUPIED | FULL | FAULT)"]
        ARB["Safety Arbitration Layer\n(E-Stop > Fault > Anti-Crush > Capacity)"]
        GFSM["Gate Controller FSM\n(CLOSED | OPENING | OPEN | CLOSING | BLOCKED | EMERGENCY | FAULT)"]
    end

    subgraph Outputs["Actuators, Local UI & Telemetry"]
        SERVO["Shared Reversible Servo (Ext 5V + GND)"]
        LOCAL["0.96 I2C OLED + LEDs + Active Buzzer"]
        MQTT_OUT["Non-Blocking MQTT Sync (127.0.0.1:1883)"]
    end

    HC --> FLT
    IR --> FLT
    BTN --> ARB
    MQTT_IN -->|"Advisory Requests"| ARB

    FLT --> PFSM
    FLT --> ARB
    PFSM -->|"entry_allowed, parking_fault, occupied"| ARB
    GFSM -->|"gate_moving"| PFSM
    ARB --> GFSM

    GFSM --> SERVO
    PFSM --> LOCAL
    GFSM --> LOCAL
    PFSM --> MQTT_OUT
    GFSM --> MQTT_OUT
```
