# MQTT Topic Specification — Smart Parking IoT + CPS

> **Stage:** Software Step — MQTT Foundation  
> **Broker:** Local Eclipse Mosquitto (`127.0.0.1:1883`)  
> **Note:** These topic definitions form the software integration contract shared by the Mock Simulator, Web Dashboard, and future ESP32 firmware.

---

## 1. Topic Summary

### 1.1 State, Telemetry, and Alert Topics (Device / Simulator -> Broker -> Dashboard)

| Topic | Direction | QoS | Retain | Purpose |
| :--- | :--- | :-: | :-: | :--- |
| `parking/slots/1/state` | Publisher -> Dashboard | 1 | `true` | Occupancy and sensor health state for Slot 1 |
| `parking/slots/2/state` | Publisher -> Dashboard | 1 | `true` | Occupancy and sensor health state for Slot 2 |
| `parking/slots/3/state` | Publisher -> Dashboard | 1 | `true` | Occupancy and sensor health state for Slot 3 |
| `parking/slots/4/state` | Publisher -> Dashboard | 1 | `true` | Occupancy and sensor health state for Slot 4 |
| `parking/occupancy/state` | Publisher -> Dashboard | 1 | `true` | Aggregate slot counts (`total`, `occupied`, `available`, `lotState`) |
| `parking/gate/state` | Publisher -> Dashboard | 1 | `true` | Gate FSM state, barrier position, and entry/exit trigger state |
| `parking/system/state` | Publisher -> Dashboard | 1 | `true` | Controller online/offline status (LWT target), mode, and uptime |
| `parking/telemetry` | Publisher -> Dashboard | 0 | `false` | Periodic diagnostic telemetry snapshot (Wi-Fi/sim metrics, cycle info) |
| `parking/alerts` | Publisher -> Dashboard | 1 | `false` | Safety verifications, fault alerts, and operational event notifications |

### 1.2 Dashboard Command Topics (Dashboard -> Broker -> Device / Simulator)

| Topic | Direction | QoS | Retain | Purpose |
| :--- | :--- | :-: | :-: | :--- |
| `parking/control/manual` | Dashboard -> Controller | 1 | `false` | Supervised manual gate request (`OPEN` or `CLOSE`) |
| `parking/control/emergency` | Dashboard -> Controller | 1 | `false` | Emergency hold / safe override command (`ACTIVATE` or `RELEASE`) |
| `parking/control/reset` | Dashboard -> Controller | 1 | `false` | Request to clear latched non-hardware faults and re-evaluate FSMs |

---

## 2. Subscription Patterns

- **Dashboard MQTT Client subscribes to:**
  - `parking/slots/+/state`
  - `parking/occupancy/state`
  - `parking/gate/state`
  - `parking/system/state`
  - `parking/telemetry`
  - `parking/alerts`
- **Controller / Mock Simulator subscribes to:**
  - `parking/control/manual`
  - `parking/control/emergency`
  - `parking/control/reset`

---

## 3. Retain & LWT Conventions

1. **Retained State Topics:** `parking/slots/{1..4}/state`, `parking/occupancy/state`, `parking/gate/state`, and `parking/system/state` use `retain: true` so a newly connected Dashboard immediately receives the latest known state.
2. **Non-Retained Streams & Commands:** `parking/telemetry`, `parking/alerts`, and all `parking/control/*` topics use `retain: false` so stale alerts or stale gate commands are never replayed automatically on reconnect.
3. **Last Will and Testament (LWT):** Publishers configure an LWT on `parking/system/state` with `retain: true` marking `"status": "OFFLINE"` in case of ungraceful disconnect.
