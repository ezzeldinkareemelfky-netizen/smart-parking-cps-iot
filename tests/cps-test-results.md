# CPS Executable Simulation & Invariant Test Results

> **Executed At:** 2026-12-04T10:05:13.594Z  
> **Test Method:** Deterministic non-blocking tick simulation (`simulations/cps-engine.js`, `T_tick = 20 ms`) with per-tick invariant checks.  
> **Verification Boundary:** This is **executable simulation and invariant testing**, **NOT** formal model checking (UPPAAL / nuXmv verification has not been performed). No physical ESP32 hardware was connected.

---

## 1. Summary

- **Total Tests:** 12
- **Passed:** 12
- **Failed:** 0

| Test ID | Scenario | Safety Properties | Result |
| :-: | :--- | :--- | :-: |
| **CPS-T01** | Normal vehicle entry when space is available | SP-01, SP-08 | **PASS** |
| **CPS-T02** | Normal vehicle exit | SP-08 | **PASS** |
| **CPS-T03** | Entry denied when occupied == capacity (exit still permitted) | SP-01, SP-08 | **PASS** |
| **CPS-T04** | Obstacle detected during gate closing | SP-02 | **PASS** |
| **CPS-T05** | Emergency Stop during gate movement | SP-03 | **PASS** |
| **CPS-T06** | Gate opening timeout | SP-04, SP-05, SP-06 | **PASS** |
| **CPS-T07** | Gate closing timeout | SP-04, SP-05, SP-06 | **PASS** |
| **CPS-T08** | Sensor fault or stale sensor (latched until explicit reset) | SP-04, SP-06 | **PASS** |
| **CPS-T09** | Dashboard manual command during a fault | SP-04, SP-06, SP-07 | **PASS** |
| **CPS-T10** | MQTT disconnection while local safety logic continues | SP-09, SP-02, SP-03 | **PASS** |
| **CPS-T11** | ESP32 reboot/boot-settle while cars are already present | SP-08, SP-10 | **PASS** |
| **CPS-T12** | Occupancy counter mismatch & bounds protection | SP-04, SP-06, SP-08 | **PASS** |

---

## 2. Configurable Timing Assumptions Used (`cps/timing-model.md`)

| Parameter | Value `[ASSUMPTION]` |
| :--- | :---: |
| `T_tick` | `20 ms` |
| `T_ir_debounce` | `100 ms` |
| `T_obstacle_react` | `50 ms` |
| `T_max_open` | `3000 ms` |
| `T_max_close` | `3000 ms` |
| `T_open_hold` | `2000 ms` |
| `T_blocked_dwell` | `1500 ms` |
| `T_slot_sample` | `100 ms` |
| `T_slot_debounce` | `800 ms` |
| `T_sensor_stale` | `5000 ms` |
| `T_boot_settle` | `1500 ms` |
| `T_counter_reconcile` | `5000 ms` |
| `nominalOpenMs` | `1000 ms` |
| `nominalCloseMs` | `1000 ms` |

---

## 3. Detailed Test Cases

### CPS-T01 — Normal vehicle entry when space is available (PASS)
- **Initial State:** Parking=EMPTY(occ=0/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Input / Event:** Entry IR active (140ms) -> Gate opens -> Slot 1 HC-SR04 occupied (900ms) -> Gate closes
- **State Transitions:** t=100ms GateController: CLOSED -> OPENING (EV_ENTRY_REQ); t=1120ms GateController: OPENING -> OPEN (EV_OPEN_DONE); t=2040ms ParkingController: EMPTY -> PARTIALLY_OCCUPIED (EV_SLOT_OCCUPIED(1)); t=3120ms GateController: OPEN -> CLOSING (EV_CLOSE_TRIGGER); t=4140ms GateController: CLOSING -> CLOSED (EV_CLOSE_DONE)
- **Expected Result:** Gate transitions CLOSED -> OPENING -> OPEN -> CLOSING -> CLOSED; Parking transitions EMPTY -> PARTIALLY_OCCUPIED (occupied=1); SP-01 and SP-08 hold.
- **Actual Result:** Parking=PARTIALLY_OCCUPIED(occ=1/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Safety Properties Checked:** SP-01, SP-08
- **Status:** **PASS**

### CPS-T02 — Normal vehicle exit (PASS)
- **Initial State:** Parking=PARTIALLY_OCCUPIED(occ=1/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Input / Event:** Slot 1 starts occupied -> Exit IR active (140ms) -> Gate opens -> Slot 1 vacated (900ms) -> Gate closes
- **State Transitions:** t=100ms GateController: CLOSED -> OPENING (EV_EXIT_REQ); t=1120ms GateController: OPENING -> OPEN (EV_OPEN_DONE); t=2040ms ParkingController: PARTIALLY_OCCUPIED -> EMPTY (EV_SLOT_VACATED(1)); t=3120ms GateController: OPEN -> CLOSING (EV_CLOSE_TRIGGER); t=4140ms GateController: CLOSING -> CLOSED (EV_CLOSE_DONE)
- **Expected Result:** Gate completes OPENING -> OPEN -> CLOSING -> CLOSED; Parking transitions PARTIALLY_OCCUPIED -> EMPTY (occupied=0); SP-08 holds.
- **Actual Result:** Parking=EMPTY(occ=0/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Safety Properties Checked:** SP-08
- **Status:** **PASS**

### CPS-T03 — Entry denied when occupied == capacity (exit still permitted) (PASS)
- **Initial State:** Parking=FULL(occ=4/4, entryAllowed=false), Gate=CLOSED(angle=0, servo=true)
- **Input / Event:** Lot FULL (4/4) -> Entry IR active (160ms) -> then Exit IR active (140ms) and Slot 1 vacated
- **State Transitions:** t=260ms GateController: CLOSED -> OPENING (EV_EXIT_REQ); t=1280ms GateController: OPENING -> OPEN (EV_OPEN_DONE); t=2200ms ParkingController: FULL -> PARTIALLY_OCCUPIED (EV_SLOT_VACATED(1)); t=3280ms GateController: OPEN -> CLOSING (EV_CLOSE_TRIGGER); t=4300ms GateController: CLOSING -> CLOSED (EV_CLOSE_DONE)
- **Expected Result:** Entry IR keeps Gate CLOSED (LOT_FULL_DENIED); Exit IR opens Gate, Slot 1 vacates -> PARTIALLY_OCCUPIED (occupied=3); SP-01 and SP-08 hold.
- **Actual Result:** AfterEntryDenied=CLOSED; Final: Parking=PARTIALLY_OCCUPIED(occ=3/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Safety Properties Checked:** SP-01, SP-08
- **Status:** **PASS**

### CPS-T04 — Obstacle detected during gate closing (PASS)
- **Initial State:** Parking=EMPTY(occ=0/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Input / Event:** Gate in CLOSING -> obstacleDetected=true (100ms) -> obstacleDetected=false (3600ms)
- **State Transitions:** t=100ms GateController: CLOSED -> OPENING (EV_ENTRY_REQ); t=1120ms GateController: OPENING -> OPEN (EV_OPEN_DONE); t=3120ms GateController: OPEN -> CLOSING (EV_CLOSE_TRIGGER); t=3560ms GateController: CLOSING -> BLOCKED (EV_OBSTACLE_DETECTED); t=5140ms GateController: BLOCKED -> OPEN (EV_OBSTACLE_CLEARED); t=5160ms GateController: OPEN -> CLOSING (EV_CLOSE_TRIGGER); t=6180ms GateController: CLOSING -> CLOSED (EV_CLOSE_DONE)
- **Expected Result:** Gate reacts within T_obstacle_react <= 50ms (20ms tick), transitions CLOSING -> BLOCKED, never closes while obstructed, recovers safely to CLOSED after clear.
- **Actual Result:** Before=CLOSING, During=BLOCKED(react=20ms), Final=CLOSED
- **Safety Properties Checked:** SP-02
- **Status:** **PASS**

### CPS-T05 — Emergency Stop during gate movement (PASS)
- **Initial State:** Parking=EMPTY(occ=0/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Input / Event:** Gate OPENING -> eStopButton=true -> entryIr=true & manual OPEN -> emergency RELEASE
- **State Transitions:** t=100ms GateController: CLOSED -> OPENING (EV_ENTRY_REQ); t=560ms GateController: OPENING -> EMERGENCY (EV_ESTOP_ASSERTED); t=860ms GateController: EMERGENCY -> CLOSED (EV_ESTOP_RELEASED)
- **Expected Result:** Gate enters EMERGENCY immediately with servoEnabled=false, angle frozen, ignores entry & manual OPEN; safe RELEASE returns to CLOSED.
- **Actual Result:** DuringEstop=EMERGENCY(servo=false), Final=CLOSED
- **Safety Properties Checked:** SP-03
- **Status:** **PASS**

### CPS-T06 — Gate opening timeout (PASS)
- **Initial State:** Parking=EMPTY(occ=0/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Input / Event:** Entry IR -> OPENING with servoJammedOpen=true beyond T_max_open (3000ms) -> jam cleared + Entry IR repeated without Reset
- **State Transitions:** t=100ms GateController: CLOSED -> OPENING (EV_ENTRY_REQ); t=3100ms GateController: OPENING -> FAULT (EV_OPEN_TIMEOUT)
- **Expected Result:** Gate enters FAULT (GATE_OPEN_TIMEOUT) with servoEnabled=false and remains latched in FAULT (never auto-opens) when jam clears.
- **Actual Result:** DuringFault=FAULT(GATE_OPEN_TIMEOUT), Final=FAULT(latched=true)
- **Safety Properties Checked:** SP-04, SP-05, SP-06
- **Status:** **PASS**

### CPS-T07 — Gate closing timeout (PASS)
- **Initial State:** Parking=EMPTY(occ=0/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Input / Event:** Gate enters CLOSING with servoJammedClose=true beyond T_max_close (3000ms) -> then explicit resetButton=true
- **State Transitions:** t=100ms GateController: CLOSED -> OPENING (EV_ENTRY_REQ); t=1120ms GateController: OPENING -> OPEN (EV_OPEN_DONE); t=3120ms GateController: OPEN -> CLOSING (EV_CLOSE_TRIGGER); t=6120ms GateController: CLOSING -> FAULT (EV_CLOSE_TIMEOUT); t=6460ms GateController: FAULT -> CLOSED (EV_RESET_CMD)
- **Expected Result:** Gate enters FAULT (GATE_CLOSE_TIMEOUT), disables servo, and stays latched until explicit reset returns it to CLOSED.
- **Actual Result:** DuringFault=FAULT(GATE_CLOSE_TIMEOUT), AfterReset=CLOSED
- **Safety Properties Checked:** SP-04, SP-05, SP-06
- **Status:** **PASS**

### CPS-T08 — Sensor fault or stale sensor (latched until explicit reset) (PASS)
- **Initial State:** Parking=PARTIALLY_OCCUPIED(occ=1/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Input / Event:** Slot 2 reading frozen > T_sensor_stale (5000ms) -> Slot 2 reading valid again + Entry IR (no reset) -> then resetButton=true
- **State Transitions:** t=5000ms ParkingController: PARTIALLY_OCCUPIED -> FAULT (EV_SENSOR_FAULT:SLOT_SENSOR_STALE); t=5000ms GateController: CLOSED -> FAULT (EV_CRITICAL_FAULT:PARKING_FAULT_INTERLOCK); t=5520ms ParkingController: FAULT -> PARTIALLY_OCCUPIED (EV_RESET_CMD(reconciled=1)); t=5520ms GateController: FAULT -> CLOSED (EV_RESET_CMD)
- **Expected Result:** Parking enters FAULT (SLOT_SENSOR_STALE), Gate enters FAULT interlock, fault stays latched after raw sensor recovers, and clears only on explicit safe reset.
- **Actual Result:** NoReset=FAULT/FAULT (occ=1,avail=2,fault=1), AfterReset=Parking=PARTIALLY_OCCUPIED(occ=1/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Safety Properties Checked:** SP-04, SP-06
- **Status:** **PASS**

### CPS-T09 — Dashboard manual command during a fault (PASS)
- **Initial State:** Parking=EMPTY(occ=0/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Input / Event:** Slot 1 fault active -> Dashboard manual OPEN & CLOSE -> unsafe Dashboard RESET -> restore sensor + valid Dashboard RESET
- **State Transitions:** t=20ms ParkingController: EMPTY -> FAULT (EV_SENSOR_FAULT:SLOT_SENSOR_INVALID); t=20ms GateController: CLOSED -> FAULT (EV_CRITICAL_FAULT:PARKING_FAULT_INTERLOCK); t=200ms ParkingController: FAULT -> EMPTY (EV_RESET_CMD(reconciled=0)); t=200ms GateController: FAULT -> CLOSED (EV_RESET_CMD)
- **Expected Result:** Dashboard OPEN/CLOSE rejected with MANUAL_DENIED_FAULT; unsafe RESET rejected; valid RESET clears FAULT to EMPTY/CLOSED.
- **Actual Result:** AfterUnsafeReset=FAULT, AfterValidReset=Parking=EMPTY(occ=0/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Safety Properties Checked:** SP-04, SP-06, SP-07
- **Status:** **PASS**

### CPS-T10 — MQTT disconnection while local safety logic continues (PASS)
- **Initial State:** Parking=EMPTY(occ=0/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Input / Event:** mqttConnected=false -> Entry IR -> Slot 1 occupied -> obstacle during CLOSING -> clear -> close -> mqttConnected=true
- **State Transitions:** t=100ms GateController: CLOSED -> OPENING (EV_ENTRY_REQ); t=1120ms GateController: OPENING -> OPEN (EV_OPEN_DONE); t=2040ms ParkingController: EMPTY -> PARTIALLY_OCCUPIED (EV_SLOT_OCCUPIED(1)); t=3120ms GateController: OPEN -> CLOSING (EV_CLOSE_TRIGGER); t=3560ms GateController: CLOSING -> BLOCKED (EV_OBSTACLE_DETECTED); t=5140ms GateController: BLOCKED -> OPEN (EV_OBSTACLE_CLEARED); t=5160ms GateController: OPEN -> CLOSING (EV_CLOSE_TRIGGER); t=6180ms GateController: CLOSING -> CLOSED (EV_CLOSE_DONE); t=7260ms GateController: CLOSED -> EMERGENCY (EV_ESTOP_ASSERTED); t=7300ms GateController: EMERGENCY -> CLOSED (EV_ESTOP_RELEASED)
- **Expected Result:** Zero MQTT messages published while disconnected; local entry, anti-crush BLOCKED, and Slot 1 occupancy complete offline; retained snapshot syncs on reconnect.
- **Actual Result:** OfflineBlocked=BLOCKED, OfflineEstop=EMERGENCY, OfflineDone=Parking=PARTIALLY_OCCUPIED(occ=1/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true), ReconnectMsgs=7
- **Safety Properties Checked:** SP-09, SP-02, SP-03
- **Status:** **PASS**

### CPS-T11 — ESP32 reboot/boot-settle while cars are already present (PASS)
- **Initial State:** Parking=EMPTY(occ=0/4, entryAllowed=false), Gate=CLOSED(angle=0, servo=true)
- **Input / Event:** Boot with Slots 1 & 3 occupied (skipBoot=false) -> Entry IR during T_boot_settle -> finish T_boot_settle (1500ms)
- **State Transitions:** t=1500ms ParkingController: EMPTY -> PARTIALLY_OCCUPIED (EV_BOOT_SYNC(occupied=2))
- **Expected Result:** Gate stays CLOSED during boot settle; after T_boot_settle, Parking initializes PARTIALLY_OCCUPIED with occupied=2.
- **Actual Result:** DuringBoot=CLOSED(booting=true,unk=4), Final=Parking=PARTIALLY_OCCUPIED(occ=2/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Safety Properties Checked:** SP-08, SP-10
- **Status:** **PASS**

### CPS-T12 — Occupancy counter mismatch & bounds protection (PASS)
- **Initial State:** Parking=PARTIALLY_OCCUPIED(occ=1/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Input / Event:** Slot 1 occupied -> injectOccupiedCount=3 past T_counter_reconcile -> forceCounterOutOfBounds=INC_OVER_FULL -> resetButton=true
- **State Transitions:** t=5000ms ParkingController: PARTIALLY_OCCUPIED -> FAULT (EV_COUNTER_MISMATCH(reconcile_timeout)); t=5000ms GateController: CLOSED -> FAULT (EV_CRITICAL_FAULT:PARKING_FAULT_INTERLOCK); t=5160ms ParkingController: FAULT -> PARTIALLY_OCCUPIED (EV_RESET_CMD(reconciled=1)); t=5160ms GateController: FAULT -> CLOSED (EV_RESET_CMD)
- **Expected Result:** Mismatch triggers Parking FAULT (OCCUPANCY_MISMATCH); occupied stays within [0, 4]; explicit reset reconciles occupied=1 and returns PARTIALLY_OCCUPIED.
- **Actual Result:** DuringMismatch=FAULT(OCCUPANCY_MISMATCH), Final=Parking=PARTIALLY_OCCUPIED(occ=1/4, entryAllowed=true), Gate=CLOSED(angle=0, servo=true)
- **Safety Properties Checked:** SP-04, SP-06, SP-08
- **Status:** **PASS**

---

## 4. Safety Invariants Checked (`SP-01`–`SP-10`)

| Property | Verified By | Status |
| :-: | :--- | :-: |
| **SP-01** | CPS-T01, CPS-T03 (+ every tick) | **PASS** |
| **SP-02** | CPS-T04, CPS-T10 (+ every tick) | **PASS** |
| **SP-03** | CPS-T05, CPS-T10 (+ every tick) | **PASS** |
| **SP-04** | CPS-T06, CPS-T07, CPS-T08, CPS-T09, CPS-T12 (+ every tick) | **PASS** |
| **SP-05** | CPS-T06, CPS-T07 | **PASS** |
| **SP-06** | CPS-T06, CPS-T07, CPS-T08, CPS-T09, CPS-T12 | **PASS** |
| **SP-07** | CPS-T09 | **PASS** |
| **SP-08** | CPS-T01, CPS-T02, CPS-T03, CPS-T11, CPS-T12 (+ every tick) | **PASS** |
| **SP-09** | CPS-T10 | **PASS** |
| **SP-10** | CPS-T11 | **PASS** |

---

## 5. Note on Existing `simulations/simulator.js`

- `simulations/simulator.js` (created in the MQTT Foundation step) remains preserved untouched so existing Dashboard MQTT demos continue to work unchanged.
- Minor behavioral difference noted for future alignment: `simulations/simulator.js` is a simplified mock publisher that accepts `parking/control/manual OPEN` without checking `occupied < 4` or `FAULT`, and treats `parking/control/reset` as clearing `emergencyActive` directly. Full CPS safety guards are implemented in `simulations/cps-engine.js`.
