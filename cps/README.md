# CPS Software Core — Smart Parking Safety Controller

> **Stage:** CPS Software Core Specification  
> **Scope:** Authoritative local control logic for the 4-slot Smart Parking Cyber-Physical System (CPS), designed to run autonomously on the ESP32 regardless of Wi-Fi or Dashboard availability.

---

## 1. Document Index

| File | Contents |
| :--- | :--- |
| [cps/parking-fsm.md](parking-fsm.md) | Parking Controller FSM (`EMPTY`, `PARTIALLY_OCCUPIED`, `FULL`, `FAULT`), events, guards, transitions, outputs, timers, invalid transitions |
| [cps/gate-fsm.md](gate-fsm.md) | Gate Controller FSM (`CLOSED`, `OPENING`, `OPEN`, `CLOSING`, `BLOCKED`, `EMERGENCY`, `FAULT`), events, guards, transitions, outputs, timers, invalid transitions |
| [cps/composition.md](composition.md) | Parallel/priority composition of Parking & Gate Controllers, local safety arbitration, offline autonomy, and MQTT contract state mapping |
| [cps/safety-properties.md](safety-properties.md) | Formal-style and testable CPS safety invariants (`SP-01`–`SP-08`) |
| [cps/timing-model.md](timing-model.md) | Configurable preliminary timing parameters (labeled as assumptions) and timing sequence diagram |

Related test and scenario documents:
- [tests/cps-test-plan.md](../tests/cps-test-plan.md)
- [simulations/cps-scenarios.md](../simulations/cps-scenarios.md)

---

## 2. Verification Status & Epistemic Distinction

To keep engineering claims strictly accurate, this project separates three distinct levels of assurance:

1. **Documented Model *(Current State in `cps/`)*:** Human-authored finite-state machines, composition rules, safety invariants, and timing assumptions documented in Markdown and Mermaid diagrams.
2. **Simulation Test *(Planned in `simulations/` & `tests/`)*:** Deterministic software execution of the CPS scenarios (including fault injection and MQTT disconnect cases) against the documented rules.
3. **Formal Verification *(Not Yet Performed)*:** Exhaustive mathematical/model-checking proof (for example, timed automata verification in UPPAAL or symbolic model checking in nuXmv). **No automated formal verification tool has been run on this model yet.**

---

## 3. Core CPS Principles (Approved Preliminary)

- **Local Autonomy:** Core safety decisions live inside the ESP32 edge controller and never depend on the Node.js/HTML Dashboard or Mosquitto connectivity.
- **Single Shared Reversible Barrier:** One Servo barrier handles both entry and exit, protected by two IR sensors around the gate area and four HC-SR04 slot sensors.
- **Fail-Safe & Latched Recovery:** Critical faults deny new entry, disable gate motion, and remain latched until an explicit safe reset (`Reset` button or safe `parking/control/reset` request).
- **Emergency Priority:** Asserting Emergency Stop immediately disables gate motion (`EMERGENCY`).
- **Anti-Crush Protection:** Detecting an obstacle during `CLOSING` immediately stops closure or reopens the gate (`BLOCKED` / `OPENING`).
