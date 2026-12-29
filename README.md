# Sidama Education Bureau — Biometric Attendance & Payroll System

Zero-dependency, offline-ready web application built on **Node.js + SQLite (`node:sqlite`)** for demonstrating and deploying fingerprint attendance-to-payroll integration for **175+ Bureau employees**.

## Quick Start (Tomorrow's Presentation)
Double-click **`START_DEMO.bat`**, or run:
```bash
node server.js
```
Then open **http://localhost:3080** in your browser. Zero internet connection required.

## Key Capabilities
- **Executive Overview** — Real-time attendance KPIs across 6 Bureau departments (175 realistic Ethiopian/Sidama staff), 7-day trend chart, live scans feed, and audit log.
- **Attendance & Exceptions Review** — Filter by date, department, and status (`Unnotified Absent`, `Missing Punch`, `Late`, `Excused`, `Present`). Click any row to inspect immutable raw punches and approve notice/leave (`Field Mission`, `Sick Leave`, `Annual Leave`, `Permission`, `Biometric Override`).
- **Live Terminal Simulator** — Tactile on-screen ZKTeco terminal mockup that records real punches straight into SQLite (`On-Time`, `Late`, `Early Exit`, `Check-Out`), plus fleet health cards and ADMS/pyzk hardware readiness.
- **Payroll Integration Engine** — Live calculation tied to configurable working-days divisor (`22`/`26`/`30`), **Lock/Unlock Period** workflow, **CSV/Excel export (UTF-8)**, and **Print Signed Official Report** (with 3 Bureau signature blocks).
- **RBAC & Bilingual UI** — Switch roles (`HR Officer`, `Bureau Head`, `Dept Head`, `Finance Officer`) and toggle **`EN` | `አማ`** (with live Gregorian + Ethiopian Calendar dual dates).
- **Real Hardware Ready** — Includes native ZKTeco ADMS receiver (`POST /iclock/cdata`) and companion `hardware/zkteco_bridge.py` polling bridge.

## 5-Minute Live Demo Flow
1. **Overview** — Point out `175` staff, pending exceptions needing HR review, and estimated daily exposure in ETB.
2. **Live Terminal** — Pick `SEB-0014`, simulate an **On-Time (08:22)** or **Late (09:08)** scan, and watch the live punch feed and dashboard update immediately.
3. **Attendance** — Filter **Exceptions**, click an unnotified employee, approve **Official Field Mission**, and show the immutable raw punch protection + audit note.
4. **Payroll** — Show the deduction updating live, toggle **With Deductions Only**, click **Print Signed Report** to preview the official Bureau memorandum, then **Export CSV** / **Lock Period**.
5. **Settings & Audit** — Toggle `Split Shift` vs `Single Shift`, `Working Days Divisor`, or switch `EN / አማ` to demonstrate local adaptability.
