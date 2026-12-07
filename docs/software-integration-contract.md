# Software Integration Contract — MQTT Foundation

> **Stage:** Software Step — MQTT Foundation  
> **Scope:** Defines how the local Mosquitto broker, Dashboard backend/UI, Mock Simulator, and future ESP32 firmware integrate over MQTT without coupling to hardware yet.

---

## 1. Broker Connection Parameters (Local Development)

- **Broker Software:** Eclipse Mosquitto (local host installation)
- **Host:** `127.0.0.1`
- **Port:** `1883` (TCP, MQTT v3.1.1 / v5 compatible; configured as `127.0.0.1:1883` by default via `MQTT_URL` env override)
- **Authentication:** None for local loopback development (`127.0.0.1`), configurable later via environment variables (`MQTT_USERNAME`, `MQTT_PASSWORD`).

---

## 2. Component Responsibilities & Data Flow

```
+------------------------+         MQTT (127.0.0.1:1883)         +-------------------------+
|  Mock Simulator /      |  --- parking/slots/{1..4}/state --->  |  Dashboard Node Server  |
|  Future ESP32 Firmware |  --- parking/occupancy/state ------>  |  (dashboard/src/        |
|                        |  --- parking/gate/state ----------->  |   server.js +           |
|  (simulations/         |  --- parking/system/state --------->  |   mqttClient.js)        |
|   simulator.js)        |  --- parking/telemetry ------------>  |                         |
|                        |  --- parking/alerts --------------->  |   HTTP + SSE Push       |
|                        |  <-- parking/control/manual --------  |           |             |
|                        |  <-- parking/control/emergency -----  |           v             |
|                        |  <-- parking/control/reset ---------  |  Plain HTML/CSS/JS UI   |
+------------------------+                                       +-------------------------+
```

### 2.1 Dashboard Backend (`dashboard/src/server.js` + `dashboard/src/mqttClient.js`)
- Connects to Mosquitto (`127.0.0.1:1883`) using the `mqtt` Node.js package.
- Subscribes to all state, telemetry, and alert topics defined in [mqtt/topics.md](../mqtt/topics.md).
- Maintains an in-memory authoritative view of the latest slot states (`1..4`), occupancy counts, gate state, system state, telemetry, alerts ring buffer, and MQTT broker connection status (`CONNECTED`, `CONNECTING`, `DISCONNECTED`, `ERROR`).
- Serves the plain HTML/CSS/JS frontend (`dashboard/src/public/`) over HTTP (`http://127.0.0.1:3000` by default, configurable via `PORT`).
- Streams live updates to connected browsers over Server-Sent Events (`GET /api/events`) and exposes `GET /api/state` and `POST /api/control`.
- Translates validated UI control actions into MQTT publishes on `parking/control/manual`, `parking/control/emergency`, and `parking/control/reset`.

### 2.2 Dashboard Frontend (`dashboard/src/public/`)
- Pure HTML, CSS, and vanilla JavaScript (no React or build bundler).
- Displays:
  1. **Four Parking Slots (`Slot 1`–`Slot 4`)** with occupancy/fault badge and timestamp.
  2. **Occupied Count** and **Available Count** (plus lot state).
  3. **Gate State** (FSM state, direction, barrier angle/position, obstruction indicator).
  4. **MQTT Connection Status** (broker connection state + controller system state).
  5. **Alerts Area** (chronological feed of `parking/alerts` messages with severity styling).
  6. **Control Triggers** for `parking/control/manual`, `parking/control/emergency`, and `parking/control/reset`.

### 2.3 Mock Simulator (`simulations/simulator.js`)
- Connects to Mosquitto (`127.0.0.1:1883`) as a stand-in for the ESP32 CPS controller.
- Publishes initial retained state for all 4 slots, occupancy, gate, and system status.
- Executes deterministic simulated traffic:
  - **One simulated vehicle entry:** Entry sensor trigger -> `OPENING` -> `OPEN` -> vehicle occupies a free slot -> slot/occupancy update -> `CLOSING` -> `CLOSED` + telemetry & alert.
  - **One simulated vehicle exit:** Exit sensor trigger -> `OPENING` -> `OPEN` -> slot becomes free -> slot/occupancy update -> `CLOSING` -> `CLOSED` + telemetry & alert.
- Subscribes to `parking/control/*` so Dashboard control commands can also be tested end-to-end against the simulator while it stays connected (or run in `--once` mode for quick scripted verification).

---

## 3. CPS Boundary Notice (For Future ESP32 Phase)

1. This integration contract defines **messaging only**. No ESP32 sensor drivers, hardware pinouts, or Arduino firmware are implemented here.
2. When ESP32 firmware is implemented in later phases, **the ESP32 remains the safety authority**: `parking/control/*` commands are treated as requests subject to local CPS Safety Verification invariants and never bypass anti-crush or capacity checks.
3. All offline local operation guarantees remain on the ESP32; the Dashboard only reflects the latest broker-received state and alerts.
