# Smart Parking IoT + CPS Safety Controller

An **IoT-Enabled Smart Parking System with a Cyber-Physical System (CPS)-Based Safety Controller**, designed around an ESP32 edge controller, deterministic non-blocking state machines, local autonomous safety verification, MQTT telemetry, and a Web Dashboard.

> **Current Stage:** **Phase 1 / CPS Software Core** (Phase 0 & MQTT Foundation complete)  
> Real ESP32 firmware and physical hardware integration have not been started yet.

---

## Planned System Capabilities

- **4 Parking Slots:** Individual slot occupancy monitoring (`Slot 1`–`Slot 4`) and real-time capacity counting.
- **ESP32 Edge Controller:** Non-blocking embedded control (no `delay()` in control paths).
- **Entry & Exit Detection:** Vehicle presence detection at the gate zone.
- **Automatic Servo Barrier:** Controlled exclusively through a deterministic Gate FSM.
- **Local Display:** On-site readout of available slots, gate state, fault alerts, and online/offline mode.
- **MQTT Communication:** Local broker messaging for telemetry, safety/fault events, and supervised operator commands.
- **Web Dashboard:** Real-time lot visualization, event/fault monitoring, and safety-gated control requests.
- **Parking FSM & Gate FSM:** Formally separated state machines for lot occupancy and barrier actuation.
- **CPS Safety Verification:** Local runtime safety guards (anti-crush barrier protection, no over-capacity entry, bounded actuation).
- **Fault Detection:** Detection and safe handling of sensor anomalies, timeouts, and contradictory inputs.
- **Offline Local Operation:** Full autonomous parking, gate control, safety enforcement, and local display operation without Wi-Fi or MQTT connectivity.

---

## Repository Structure

```text
smart-parking-cps-iot/
├── docs/           # Planning, requirements, architecture, BOM, assumptions, roadmap, integration contract
├── firmware/       # ESP32 Arduino IDE firmware (not yet created)
├── dashboard/      # Plain HTML/CSS/JS + Node.js MQTT Web Dashboard (MQTT Foundation complete)
├── mqtt/           # MQTT topic & JSON payload contracts
├── cps/            # Documented Parking/Gate FSMs, composition, safety properties, timing model
├── simulations/    # Mock MQTT simulator & CPS scenario specifications
├── tests/          # MQTT & CPS test plans
└── README.md       # Project overview and navigation
```

---

## Development Toolchain (Confirmed)

- **Antigravity:** Project planning, documentation, firmware source-code editing, dashboard development, MQTT testing, simulation, and test planning.
- **Arduino IDE `2.3.8`:** `esp32:esp32` (`4.0.0`) board package installed; used for installing libraries (when needed), compiling ESP32 firmware, uploading to the ESP32, and Serial Monitor testing. *(PlatformIO is not used.)*
- **Local Runtime Tools:** Node.js `v22.20.0` / npm `10.9.3`, Python `3.11.9` / `3.13.2`, Git `2.56.0`, and **Eclipse Mosquitto** installed and running on `127.0.0.1:1883`.

---

## Documentation Index (`docs/`)

| Document | Purpose |
| :--- | :--- |
| [docs/requirements.md](docs/requirements.md) | Functional, non-functional, and CPS safety requirements (confirmed vs. preliminary vs. open) |
| [docs/system-architecture.md](docs/system-architecture.md) | Layered CPS architecture, Parking/Gate FSM overview, safety invariants, and preliminary MQTT topology |
| [docs/hardware-bom.md](docs/hardware-bom.md) | Preliminary hardware Bill of Materials and GPIO/power considerations (no physical availability assumed) |
| [docs/assumptions.md](docs/assumptions.md) | Confirmed decisions, approved preliminary decisions, assumptions, and open items |
| [docs/roadmap.md](docs/roadmap.md) | Phased delivery roadmap from Phase 0 through Phase 5 hardware acceptance testing |
| [docs/software-integration-contract.md](docs/software-integration-contract.md) | MQTT integration contract between Mosquitto, Dashboard, Simulator, and future ESP32 |
| [cps/README.md](cps/README.md) | CPS Software Core index (Parking FSM, Gate FSM, composition, safety, timing) |
