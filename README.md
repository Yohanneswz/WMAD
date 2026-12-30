# Sidama Education Bureau — Biometric Attendance & Payroll System

Zero-dependency, offline-ready web application built on **Node.js + SQLite (`node:sqlite`)** for demonstrating and deploying fingerprint attendance-to-payroll integration for **175+ Bureau employees**.

## Quick Start

Double-click **`START_DEMO.bat`**, or run:

```bash
npm start
```

*(or `node server.js` directly)*

Then open **http://localhost:3080** in your browser. Zero internet connection or `npm install` required.

> **Reset demo data:** Stop the server, delete the `data/` folder, and run `npm start` again to re-seed a clean 175-employee SQLite database.

## Requirements
- **Node.js 22.5+** (uses the built-in `node:sqlite` module; tested on Node v24)
- Optional (only for live LAN polling against physical ZKTeco devices): Python 3 + `pyzk`

## Key Capabilities
- **Editorial Overview** — Focal attendance rate with clickable proportional status ribbon, pulse ledger (deduction exposure, awaiting notice, punctuality), interactive 7-day smooth area chart with hover breakdown, ranked department rhythm meters, priority review queue with monogram avatars, and live latest-scans strip.
- **Attendance & Exceptions Review** — Underline filter tabs (`All`, `Exceptions`, `Unnotified Absent`, `Missing Punch`, `Late`, `Excused Leave`, `Present`) with date/department/search filters and a slide-over **Employee Review Drawer** (immutable raw punches + audited excuse/override approvals).
- **3D Biometric Terminal** — Transparent floating 3D hardware render with cursor-tracked tilt, glowing top LED status bar, recessed live OLED readout, and clickable optical sensor pad (`On-Time`, `Late`, `Early Exit`, `Check-Out`), plus connected device diagnostics and ADMS/pyzk readiness.
- **Payroll Integration Engine** — Live deduction calculation tied to configurable working-days divisor (`22`/`26`/`30`), **Lock/Unlock Period** workflow, UTF-8 **CSV/Excel export**, and print-ready official Bureau memorandum (white paper, 3 signature blocks).
- **RBAC, Themes & Bilingual UI** — Switch roles (`HR Officer`, `Bureau Head`, `Dept Head — Finance` scoped, `Finance Officer` read-only overrides), toggle **Light / Dark mode** (persisted in `localStorage`), and switch **`EN` | `አማ`** with live Gregorian + Ethiopian Calendar dual dates.
- **Real Hardware Ready** — Includes native ZKTeco ADMS Push receiver (`POST /iclock/cdata`) and companion `hardware/zkteco_bridge.py` TCP `4370` polling bridge.

## Project Structure
```text
├── START_DEMO.bat             # One-click Windows offline launcher
├── package.json               # Scripts (npm start, npm run check) & Node engine
├── server.js                  # Local HTTP server, REST API & ZKTeco ADMS receiver
├── db.js                      # SQLite schema, 175-employee seed & rules engine
├── public/
│   ├── index.html             # App shell, sidebar, modals & print header
│   ├── styles.css             # Light/Dark themes, Overview, 3D terminal & print CSS
│   ├── app.js                 # Interactive SPA views & live logic
│   ├── i18n.js                # English / Amharic strings & Ethiopian calendar helper
│   ├── icons.js               # Monochrome SVG icon set
│   └── assets/
│       └── terminal-hardware.png  # Transparent 3D biometric terminal cutout
└── hardware/
    ├── zkteco_bridge.py       # Python pyzk LAN polling bridge (TCP 4370)
    └── README.md              # Static IP, ADMS setup & enrollment checklist
```

## 5-Minute Live Demo Flow
1. **Overview** — Walk through the focal attendance rate, clickable status ribbon, 7-day curve, ranked departments, and *Needs attention* queue.
2. **Terminal** — Click directly on the optical glass sensor pad (`SEB-0032 · Hanna Yohannes` defaults as unnotified absent) to record a live **On-Time** or **Late** scan.
3. **Attendance** — Filter **Exceptions**, open an unnotified employee, approve **Official field mission** with an audit note, and show that raw scans remain untouched.
4. **Payroll** — Show the updated deduction totals, filter **With deductions**, preview **Print** (official signed report), and demonstrate **Export CSV** / **Lock period**.
5. **Settings** — Toggle `Split shift` vs `Single shift`, change the working-days divisor (`/22`, `/26`, `/30`), test **Dark / Light mode**, and switch **`EN / አማ`**.
