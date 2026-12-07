# MQTT Foundation Test Plan

> **Stage:** Software Step — MQTT Foundation  
> **Scope:** Verifies local Mosquitto (`127.0.0.1:1883`), topic/JSON contract compliance, Dashboard live updates, Mock Simulator transitions, and Dashboard control command publishing. Physical ESP32 hardware is **not** part of this test plan.

---

## 1. Test Environment

- **Broker:** Eclipse Mosquitto listening on `127.0.0.1:1883`
- **Dashboard Server:** `node dashboard/src/server.js` (`http://127.0.0.1:3000`)
- **Mock Simulator:** `node simulations/simulator.js`
- **CLI Inspection Tools (optional manual checks):** `mosquitto_sub`, `mosquitto_pub`

---

## 2. Test Cases

| ID | Test Case | Steps | Expected Result |
| :-: | :--- | :--- | :--- |
| **MT-01** | **Broker Reachability & Dashboard Connect** | Start Dashboard (`npm start` in `dashboard/`). Query `GET /api/state` or inspect UI header. | `mqttStatus` transitions to `CONNECTED` (`mqtt://127.0.0.1:1883`). |
| **MT-02** | **Initial 4-Slot & Gate State Delivery** | Run Mock Simulator (`node simulations/simulator.js --once --step-ms 150`). | Dashboard receives `parking/slots/1..4/state` (`FREE`), `parking/occupancy/state` (`0` occupied, `4` available), `parking/gate/state` (`CLOSED`), and `parking/system/state` (`ONLINE`). |
| **MT-03** | **Simulated Vehicle Entry Flow** | Observe MQTT messages & Dashboard state during Simulator entry phase. | Gate transitions `OPENING` -> `OPEN` -> `CLOSING` -> `CLOSED`; Slot 1 updates to `OCCUPIED`; `occupiedCount = 1`, `availableCount = 3`; alert `ENTRY_COMPLETED` appears in Alerts Area. |
| **MT-04** | **Simulated Vehicle Exit Flow** | Observe MQTT messages & Dashboard state during Simulator exit phase. | Gate transitions `OPENING` -> `OPEN` -> `CLOSING` -> `CLOSED`; Slot 1 returns to `FREE`; `occupiedCount = 0`, `availableCount = 4`; alert `EXIT_COMPLETED` appears in Alerts Area. |
| **MT-05** | **Telemetry & Alerts Stream** | Check `messageCount`, `telemetry`, and `alerts` via UI / `GET /api/state`. | `parking/telemetry` updates `cycle` and `event`; `parking/alerts` entries render in the Alerts Area with severity and timestamp. |
| **MT-06** | **Dashboard Control Publishing** | With Simulator running in interactive mode (or `mosquitto_sub -t "parking/control/#"`), trigger Manual Open/Close, Emergency Activate/Release, and Reset via UI or `POST /api/control`. | Messages are published to `parking/control/manual`, `parking/control/emergency`, and `parking/control/reset`, received by subscriber/simulator, and reflected back as gate/system/alert updates. |
| **MT-07** | **SSE Real-Time Push to Browser** | Open `http://127.0.0.1:3000` (or listen to `GET /api/events`) while Simulator publishes transitions. | Browser UI updates live without manual page refresh. |
| **IT-01** | **CPS Entry/Exit Round-Trip** | Run `simulator.js --scenario default --once` with Dashboard connected. | Dashboard receives CPS-driven slot/occupancy/gate transitions and `ENTRY_GRANTED` / `EXIT_GRANTED` alerts. |
| **IT-02** | **Parking Full Blocks Entry & Permits Exit** | Run `simulator.js --scenario parking-full` (`4/4 FULL`) + send `POST /api/control` `manual OPEN`, then run `--once` to trigger Exit. | Dashboard verifies `totalSlots=4`, `occupiedCount=4`, `availableCount=0`, `lotState=FULL`, `gate.state=CLOSED`, Entry IR & Dashboard `manual OPEN` both denied with `ENTRY_DENIED_FULL`, and Exit IR remains permitted (`EXIT_GRANTED`, `4 -> 3`). |
| **IT-03** | **Obstacle During Closing via MQTT** | Run `simulator.js --scenario obstacle-closing --once`. | Dashboard receives `HOLD_OBSTRUCTED` (`obstructed: true`), `GATE_BLOCKED_OBSTACLE` alert, and safe return to `CLOSED`. |
| **IT-04** | **Emergency Blocks Manual Open** | Run `simulator.js --scenario emergency-stop` and send `POST /api/control` `manual OPEN`. | Dashboard receives `FAULT_SAFE` (`emergencyActive: true`), `MANUAL_DENIED_EMERGENCY` alert; gate remains halted. |
| **IT-05** | **Gate Timeout Latches Fault & Blocks Manual Open** | Run `simulator.js --scenario gate-timeout` and send `POST /api/control` `manual OPEN`. | Dashboard receives `FAULT_SAFE` (`mode: "FAULT"`), `GATE_TIMEOUT` and `MANUAL_DENIED_FAULT` alerts; gate stays latched. |
| **IT-06** | **Sensor Fault & Valid Safe Recovery** | Run `simulator.js --scenario sensor-fault` and test `manual OPEN` + `reset`. | Dashboard receives `DEGRADED` (`capacity=4, occupiedCount=1, availableCount=2, faultCount=1, unknownCount=0, entryAllowed=false`), `SENSOR_FAULT` alert, rejects `manual OPEN` (`MANUAL_DENIED_FAULT`), and recovers to `AVAILABLE` (`1/4`, `availableCount=3, faultCount=0`) on valid `reset`. |
| **IT-07** | **MQTT Disconnect & Reconnect Sync** | Run `simulator.js --scenario mqtt-disconnect --once`. | Simulator completes entry + obstacle handling offline and pushes retained `occupiedCount: 1` / `CLOSED` to Dashboard on reconnect. |

---

## 3. Automated Integration Test Script & Demo Guide

Run with Mosquitto listening on `127.0.0.1:1883`:

```powershell
node tests/mqtt-cps-integration-test.js
```

For step-by-step live presentation commands and expected Dashboard UI behavior across all 9 scenarios, see [docs/demo-scenarios.md](../docs/demo-scenarios.md).

## 4. Manual CLI Spot-Check Commands (PowerShell)

```powershell
# Subscribe to all parking topics (using full path if mosquitto is not on PATH)
& "C:\Program Files\mosquitto\mosquitto_sub.exe" -h 127.0.0.1 -p 1883 -t "parking/#" -v

# Publish a manual alert test
& "C:\Program Files\mosquitto\mosquitto_pub.exe" -h 127.0.0.1 -p 1883 -t "parking/alerts" -m '{"severity":"WARNING","code":"TEST_ALERT","message":"Manual CLI test"}'
```
