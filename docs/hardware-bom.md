# Hardware Bill of Materials (BOM) — Preliminary Draft

> **Stage:** Updated with Approved Preliminary Hardware Choices  
> **Important Notice:** No real hardware is currently connected and physical stock is not assumed verified. Exact GPIO pinouts and permanent wiring are **not** locked until firmware/hardware bring-up.

---

## 1. Confirmed & Approved Preliminary Hardware Decisions

1. **Primary Microcontroller:** **ESP32** development board (`esp32:esp32` `4.0.0` installed in Arduino IDE `2.3.8`; exact DevKit variant/pinout TBD).
2. **Barrier Actuator:** **One (1) shared reversible Servo barrier** for both entry and exit.
3. **Servo Power Architecture:** **External regulated 5V supply** for the Servo with **common `GND`** shared with the ESP32.
4. **Slot Occupancy Sensors:** **Four (4) HC-SR04 ultrasonic sensors** (one per parking slot: `Slot 1`–`Slot 4`).
5. **Gate Zone Sensors:** **Two (2) IR sensors** around the gate area for entry/exit detection.
6. **Local Display:** **0.96-inch I2C OLED display** (`SSD1306`).
7. **Local Feedback & Safety Controls:** **Status LEDs**, **active buzzer**, physical **Emergency Stop button**, and physical **Reset button**.

---

## 2. Preliminary Hardware BOM (No Physical Stock Assumed)

| # | Component | Qty | Selected Candidate | Status | Notes / Electrical Considerations |
| :-: | :--- | :-: | :--- | :--- | :--- |
| 1 | Microcontroller | 1 | ESP32 DevKit (30-pin or 38-pin, ESP-WROOM-32) | Board Variant Open | 3.3V GPIO logic; USB-to-UART for Arduino IDE `2.3.8` flashing & Serial Monitor. |
| 2 | Slot Occupancy Sensors | 4 | HC-SR04 Ultrasonic Sensors | Approved Preliminary | 5V VCC; each 5V `ECHO` output **must** be stepped down to 3.3V (voltage divider or level shifter) before ESP32 GPIO. |
| 3 | Gate Entry/Exit Sensors | 2 | IR Obstacle / Detection Sensors | Approved Preliminary | Positioned around gate zone for entry/exit triggering and gate obstruction detection; verify 3.3V-safe output. |
| 4 | Barrier Servo Motor | 1 | Reversible PWM Servo (e.g., SG90 / MG90S / MG996R) | Approved Preliminary | Shared entry/exit barrier; powered strictly from external regulated 5V supply with common `GND`. |
| 5 | Local Display | 1 | 0.96" I2C OLED (SSD1306, 128x64) | Approved Preliminary | Runs natively at 3.3V over I2C (`SDA`, `SCL`). |
| 6 | External 5V Power Supply | 1 | External regulated 5V supply (common `GND` with ESP32) | Approved Preliminary | Supplies Servo and 5V HC-SR04 VCC cleanly without browning out ESP32. |
| 7 | Level Shifting / Resistors | 4+ ch | Voltage dividers (e.g., 1kΩ / 2kΩ) or bidirectional level shifters | Preliminary Assumption | Required on 4x HC-SR04 `ECHO` lines (5V -> 3.3V). |
| 8 | Status LEDs | 2–3 | LEDs (e.g., Ready/Free, Full/Blocked, Fault/Emergency) + 220–330Ω resistors | Approved Preliminary | Local visual status indicators. |
| 9 | Active Buzzer | 1 | 3.3V/5V Active Buzzer (+ transistor driver if >12mA) | Approved Preliminary | Audible alert on fault, emergency stop, or denied entry. |
| 10 | Emergency Stop & Reset Buttons | 2 | Momentary/latching E-Stop switch + momentary Reset push-button | Approved Preliminary | Debounced digital inputs (internal/external pull-up); E-Stop immediately disables gate motion. |
| 11 | Prototyping & Interconnect | 1 set | Breadboard(s), jumper wires, physical barrier arm | Preliminary Assumption | No permanent hardware design or wiring locked yet. |

---

## 3. Preliminary GPIO Budget Check (Pinout Not Finalized)

- **I2C OLED (SSD1306):** 2 GPIOs (`SDA`, `SCL`).
- **4x HC-SR04 Slot Sensors:** 8 GPIOs if individual `TRIG` + `ECHO` per sensor (or 5 GPIOs if sharing a common `TRIG` sequentially—pending decision).
- **2x Gate IR Sensors:** 2 GPIOs.
- **1x Servo PWM:** 1 PWM-capable GPIO.
- **Emergency Stop + Reset Buttons:** 2 GPIOs.
- **Status LEDs (2–3) + Active Buzzer (1):** 3–4 GPIOs.
- **Estimated Total:** ~18–19 GPIOs (or ~15–16 with shared `TRIG`), comfortably within an ESP32 DevKit GPIO budget once flash/strapping/input-only constraints are mapped.

> **Important:** Exact GPIO pin assignments are **not** finalized here and no physical hardware is connected.

---

## 4. Decisions Still Requiring Approval

1. **Exact ESP32 DevKit Pin Count & Variant** (30-pin vs. 38-pin) and final GPIO pinout.
2. **HC-SR04 Trigger Wiring:** 4 independent `TRIG` pins vs. 1 shared `TRIG` or sequential polling schedule.
3. **Physical Emergency Stop Switch Type:** Latching mushroom/toggle switch vs. momentary button with software latch.
4. **Servo Model & Power Current Rating** (e.g., SG90/MG90S vs. MG996R) once physical parts are inspected.
