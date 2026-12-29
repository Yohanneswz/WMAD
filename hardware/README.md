# Connecting Real ZKTeco Hardware

This system supports **two production-grade ingestion methods** out of the box — zero changes to the dashboard or payroll engine required.

## Option 1: ADMS / Push Protocol *(Recommended for SpeedFace / uFace / newer K-series)*
1. Connect the ZKTeco terminal via **Ethernet (Cat6)** to the Bureau LAN and assign a **static IP** (e.g. `192.168.10.21`).
2. On the terminal menu: `Comm. → Cloud Server Setting`:
   - **Enable Domain Name:** Off
   - **Server Address:** Local server PC IP (e.g. `192.168.10.10`)
   - **Server Port:** `3080`
3. Punches arrive automatically in real time at:
   ```text
   POST http://<server-ip>:3080/iclock/cdata?SN=TERM-01
   ```

## Option 2: LAN TCP Polling (`zkteco_bridge.py`) *(Works on ALL ZKTeco models, including K40/K50)*
1. Ensure employee IDs enrolled on the terminal match numeric portion of `SEB-XXXX` (e.g. `14` → `SEB-0014`).
2. Edit `TERMINALS` inside [zkteco_bridge.py](./zkteco_bridge.py) with the real terminal IPs.
3. Install `pyzk` and run:
   ```bash
   pip install pyzk
   python zkteco_bridge.py
   ```

## On-Site Enrollment Checklist (170+ Staff ≈ 3 Hours)
- Enroll **2 fingers per employee** (right & left index) so a minor cut never blocks scanning.
- Issue **RFID backup cards** to any employee whose fingerprints consistently fail.
- Install a **mini-UPS** on each terminal + LAN switch so power outages never stop check-ins.
- Keep `TERM-01` and `TERM-02` mounted at main entry points to avoid morning queues.
