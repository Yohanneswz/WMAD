#!/usr/bin/env python3
"""
Sidama Education Bureau — ZKTeco Hardware Sync Bridge
-----------------------------------------------------
Connects physical ZKTeco biometric terminals (K40, K50, MB460, uFace,
SpeedFace-V5L) over LAN TCP Port 4370 using `pyzk`, pulls new verified
attendance logs, and posts them into the local Attendance & Payroll API.

Install dependency once (only when deploying to real hardware):
    pip install pyzk requests

Run continuously as a Windows Service / Task Scheduler job:
    python zkteco_bridge.py
"""

import json
import time
import urllib.request
from datetime import datetime

SERVER_INGEST_URL = "http://127.0.0.1:3080/api/punches/ingest"
POLL_INTERVAL_SECONDS = 15

TERMINALS = [
    {"id": "TERM-01", "ip": "192.168.10.21", "port": 4370, "password": 0},
    {"id": "TERM-02", "ip": "192.168.10.22", "port": 4370, "password": 0},
]

# Track already-forwarded timestamps per terminal to prevent duplicates
SEEN_KEYS = set()


def map_verify_mode(punch_code: int) -> str:
    return {
        0: "Password",
        1: "Fingerprint",
        4: "RFID Card",
        15: "Face",
    }.get(punch_code, "Fingerprint")


def map_punch_type(status_code: int) -> str:
    return {
        0: "CHECK_IN",
        1: "CHECK_OUT",
        2: "BREAK_OUT",
        3: "BREAK_IN",
    }.get(status_code, "CHECK_IN")


def post_punch(payload: dict) -> None:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        SERVER_INGEST_URL,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5) as resp:
        resp.read()


def sync_terminal(term: dict) -> int:
    try:
        from zk import ZK  # type: ignore
    except ImportError:
        raise SystemExit("Missing dependency: run `pip install pyzk` before connecting to hardware.")

    zk = ZK(term["ip"], port=term["port"], timeout=8, password=term["password"])
    conn = None
    sent = 0
    try:
        conn = zk.connect()
        conn.disable_device()
        logs = conn.get_attendance() or []
        for entry in logs:
            ts: datetime = entry.timestamp
            uid = str(entry.user_id).strip()
            emp_code = uid if uid.startswith("SEB-") else f"SEB-{uid.zfill(4)}"
            dedup_key = f"{term['id']}|{emp_code}|{ts.isoformat()}"
            if dedup_key in SEEN_KEYS:
                continue

            payload = {
                "emp_code": emp_code,
                "punch_date": ts.strftime("%Y-%m-%d"),
                "punch_time": ts.strftime("%H:%M"),
                "punch_type": map_punch_type(getattr(entry, "status", 0)),
                "terminal_id": term["id"],
                "verify_mode": map_verify_mode(getattr(entry, "punch", 1)),
                "source": "HARDWARE_BRIDGE",
            }
            post_punch(payload)
            SEEN_KEYS.add(dedup_key)
            sent += 1
    finally:
        if conn:
            conn.enable_device()
            conn.disconnect()
    return sent


def main() -> None:
    print("Starting Sidama Education Bureau ZKTeco Sync Bridge...")
    while True:
        for term in TERMINALS:
            try:
                count = sync_terminal(term)
                if count:
                    print(f"[{datetime.now().strftime('%H:%M:%S')}] {term['id']}: synced {count} punch(es)")
            except Exception as exc:
                print(f"[{datetime.now().strftime('%H:%M:%S')}] {term['id']} error: {exc}")
        time.sleep(POLL_INTERVAL_SECONDS)


if __name__ == "__main__":
    main()
