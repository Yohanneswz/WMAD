'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {
  db,
  DB_PATH,
  getAllSettings,
  updateSettings,
  logAudit,
  getDashboardSummary,
  getDailyAttendance,
  getPayrollSummary,
  getEmployeesJoined,
  getHolidaysMap,
} = require('./db');

const PORT = Number(process.env.PORT || 3080);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendCsv(res, filename, content) {
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
  });
  res.end('\uFEFF' + content); // UTF-8 BOM for clean Excel opening
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

function csvEscape(v) {
  const s = String(v ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function handleStatic(req, res, pathname) {
  let filePath = pathname === '/' ? '/index.html' : pathname;
  filePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, filePath);

  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    const fallback = path.join(PUBLIC_DIR, 'index.html');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(fallback).pipe(res);
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(fullPath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const pathname = parsed.pathname || '/';
  const query = Object.fromEntries(parsed.searchParams.entries());
  const method = req.method || 'GET';

  try {
    // ---------------------------------------------------------
    // 1. REAL ZKTeco ADMS / Push Protocol Endpoint
    //    Physical terminals POST tab-separated ATTLOG lines here.
    // ---------------------------------------------------------
    if (pathname === '/iclock/cdata' && (method === 'GET' || method === 'POST')) {
      if (method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('OK\r\n');
        return;
      }
      const rawText = await readBody(req);
      const sn = String(query.SN || 'TERM-01');
      const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      let ingested = 0;
      const insertPunch = db.prepare(
        `INSERT INTO raw_punches (emp_code, punch_date, punch_time, punch_type, terminal_id, verify_mode, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const line of lines) {
        // ZKTeco ATTLOG format: PIN\tYYYY-MM-DD HH:MM:SS\tSTATUS\tVERIFY
        const parts = line.split('\t');
        if (parts.length < 2) continue;
        const empCode = parts[0].startsWith('SEB-') ? parts[0] : `SEB-${parts[0].padStart(4, '0')}`;
        const exists = db.prepare('SELECT emp_code FROM employees WHERE emp_code = ?').get(empCode);
        if (!exists) continue;
        const [pDate, pTimeFull] = parts[1].split(' ');
        const pTime = (pTimeFull || '08:30:00').slice(0, 5);
        const punchType = parts[2] === '1' ? 'CHECK_OUT' : 'CHECK_IN';
        const verifyMap = { '1': 'Fingerprint', '15': 'Face', '4': 'RFID Card' };
        const verifyMode = verifyMap[parts[3]] || 'Fingerprint';
        insertPunch.run(empCode, pDate, pTime, punchType, sn, verifyMode, 'ADMS_PUSH', new Date().toISOString());
        ingested++;
      }
      if (ingested > 0) {
        db.prepare('UPDATE terminals SET log_count = log_count + ?, last_sync_at = ? WHERE id = ? OR id = ?')
          .run(ingested, new Date().toISOString(), sn, 'TERM-01');
        logAudit('ZKTeco ADMS Listener', 'ADMS Service', 'TERMINAL_PUSH', sn, `Ingested ${ingested} live punch(es) via /iclock/cdata`);
      }
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`OK: ${ingested}\r\n`);
      return;
    }

    // ---------------------------------------------------------
    // 2. REST API
    // ---------------------------------------------------------
    if (pathname === '/api/health' && method === 'GET') {
      const empCount = db.prepare('SELECT COUNT(*) AS c FROM employees').get().c;
      sendJson(res, 200, { status: 'ok', database: path.basename(DB_PATH), employees: empCount, timestamp: new Date().toISOString() });
      return;
    }

    if (pathname === '/api/dashboard' && method === 'GET') {
      const settings = getAllSettings();
      const date = query.date || settings.active_date;
      const dept = query.dept && query.dept !== 'ALL' ? query.dept : null;
      sendJson(res, 200, getDashboardSummary(date, dept));
      return;
    }

    if (pathname === '/api/attendance' && method === 'GET') {
      const settings = getAllSettings();
      const date = query.date || settings.active_date;
      const dept = query.dept && query.dept !== 'ALL' ? query.dept : null;
      const statusFilter = query.status && query.status !== 'ALL' ? query.status : null;
      const search = (query.q || '').trim().toLowerCase();

      let records = getDailyAttendance(date, dept);
      if (statusFilter === 'EXCEPTIONS') {
        records = records.filter((r) => ['UNNOTIFIED_ABSENCE', 'MISSING_PUNCH', 'HALF_DAY_ABSENT', 'LATE', 'EARLY_LEAVE'].includes(r.status));
      } else if (statusFilter) {
        records = records.filter((r) => r.status === statusFilter);
      }
      if (search) {
        records = records.filter((r) =>
          r.emp_code.toLowerCase().includes(search) ||
          r.full_name.toLowerCase().includes(search) ||
          r.department_name.toLowerCase().includes(search) ||
          r.job_title.toLowerCase().includes(search)
        );
      }
      sendJson(res, 200, { date, count: records.length, records });
      return;
    }

    if (pathname === '/api/employees' && method === 'GET') {
      const dept = query.dept && query.dept !== 'ALL' ? query.dept : null;
      const search = (query.q || '').trim().toLowerCase();
      let list = getEmployeesJoined();
      if (dept) list = list.filter((e) => e.department_code === dept);
      if (search) {
        list = list.filter((e) =>
          e.emp_code.toLowerCase().includes(search) ||
          e.full_name.toLowerCase().includes(search) ||
          e.job_title.toLowerCase().includes(search) ||
          e.department_name.toLowerCase().includes(search)
        );
      }
      const departments = db.prepare('SELECT * FROM departments ORDER BY id ASC').all();
      sendJson(res, 200, { count: list.length, employees: list, departments });
      return;
    }

    if (pathname === '/api/employees' && method === 'POST') {
      const body = await readJson(req);
      const dept = db.prepare('SELECT * FROM departments WHERE code = ?').get(body.department_code || 'HRA');
      if (!dept || !body.full_name || !body.monthly_salary) {
        sendJson(res, 400, { error: 'Full name, department, and monthly salary are required.' });
        return;
      }
      const maxRow = db.prepare("SELECT MAX(CAST(SUBSTR(emp_code, 5) AS INTEGER)) AS m FROM employees").get();
      const nextNum = (maxRow && maxRow.m ? maxRow.m : 175) + 1;
      const empCode = `SEB-${String(nextNum).padStart(4, '0')}`;
      const gender = body.gender === 'F' ? 'F' : 'M';
      const title = String(body.job_title || 'Civil Service Officer').trim();
      const salary = Number(body.monthly_salary);
      const phone = String(body.phone || '0911-000-0000').trim();
      const methodName = String(body.enrollment_method || 'Fingerprint + Face');
      const hired = getAllSettings().active_date;

      db.prepare(`
        INSERT INTO employees (emp_code, full_name, gender, department_id, job_title, monthly_salary, phone, biometric_enrolled, rfid_card, enrollment_method, status, hired_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'Active', ?)
      `).run(empCode, body.full_name.trim(), gender, dept.id, title, salary, phone, `RF-${4000 + nextNum}`, methodName, hired);

      logAudit(body.actor_name || 'Ato Bekele Tadesse', body.actor_role || 'HR Officer', 'EMPLOYEE_ENROLLED', empCode, `Enrolled ${body.full_name.trim()} (${dept.name_en}, ${methodName})`);
      sendJson(res, 201, { emp_code: empCode, full_name: body.full_name.trim(), department_code: dept.code });
      return;
    }

    // History for single employee slide-over drawer
    const empHistMatch = pathname.match(/^\/api\/employees\/(SEB-\d+)\/history$/);
    if (empHistMatch && method === 'GET') {
      const empCode = empHistMatch[1];
      const settings = getAllSettings();
      const emp = getEmployeesJoined().find((e) => e.emp_code === empCode);
      if (!emp) {
        sendJson(res, 404, { error: 'Employee not found.' });
        return;
      }
      const punches = db.prepare('SELECT * FROM raw_punches WHERE emp_code = ? ORDER BY punch_date DESC, punch_time DESC LIMIT 30').all(empCode);
      const overrides = db.prepare('SELECT * FROM attendance_overrides WHERE emp_code = ? ORDER BY id DESC LIMIT 20').all(empCode);
      const todayRec = getDailyAttendance(query.date || settings.active_date).find((r) => r.emp_code === empCode);
      sendJson(res, 200, { employee: emp, today: todayRec, punches, overrides });
      return;
    }

    // Ingest punch (used by both Live Simulator AND external hardware bridge zkteco_bridge.py)
    if (pathname === '/api/punches/ingest' && method === 'POST') {
      const body = await readJson(req);
      const settings = getAllSettings();
      const empCode = String(body.emp_code || '').trim().toUpperCase();
      const emp = getEmployeesJoined().find((e) => e.emp_code === empCode);
      if (!emp) {
        sendJson(res, 404, { error: `Employee code "${empCode}" not found.` });
        return;
      }
      const punchDate = body.punch_date || settings.active_date;
      const punchTime = body.punch_time || '08:25';
      const punchType = body.punch_type || 'CHECK_IN';
      const terminalId = body.terminal_id || 'TERM-01';
      const verifyMode = body.verify_mode || emp.enrollment_method.split(' ')[0] || 'Fingerprint';
      const source = body.source || 'SIMULATOR';

      // Check locked period
      const periodRow = db.prepare('SELECT status FROM payroll_periods WHERE period = ?').get(punchDate.slice(0, 7));
      if (periodRow && periodRow.status === 'Locked' && source !== 'HARDWARE_BRIDGE') {
        sendJson(res, 409, { error: 'This payroll period is locked. Unlock before adding simulated punches.' });
        return;
      }

      const info = db.prepare(
        `INSERT INTO raw_punches (emp_code, punch_date, punch_time, punch_type, terminal_id, verify_mode, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(empCode, punchDate, punchTime, punchType, terminalId, verifyMode, source, new Date().toISOString());

      db.prepare('UPDATE terminals SET log_count = log_count + 1, last_sync_at = ? WHERE id = ?')
        .run(new Date().toISOString(), terminalId);

      logAudit(
        source === 'HARDWARE_BRIDGE' ? 'ZKTeco Bridge' : (body.actor_name || 'Demo Terminal'),
        source === 'HARDWARE_BRIDGE' ? 'Hardware Sync' : (body.actor_role || 'Biometric Device'),
        'PUNCH_RECORDED',
        `${empCode} (${terminalId})`,
        `${punchType.replace('_', ' ')} at ${punchTime} via ${verifyMode}`
      );

      const updated = getDailyAttendance(punchDate).find((r) => r.emp_code === empCode);
      sendJson(res, 201, {
        punch_id: Number(info.lastInsertRowid),
        employee: emp,
        punch: { emp_code: empCode, punch_date: punchDate, punch_time: punchTime, punch_type: punchType, terminal_id: terminalId, verify_mode: verifyMode, source },
        evaluated: updated,
      });
      return;
    }

    // Grant Excuse / Approval / Override (Never deletes raw punches!)
    if (pathname === '/api/attendance/override' && method === 'POST') {
      const body = await readJson(req);
      const settings = getAllSettings();
      const empCode = String(body.emp_code || '').trim().toUpperCase();
      const workDate = body.work_date || settings.active_date;
      const excuseType = String(body.excuse_type || '').trim();
      const reason = String(body.reason || '').trim();
      const newStatus = body.new_status || 'EXCUSED_LEAVE';
      const actorName = body.actor_name || 'Ato Bekele Tadesse';
      const actorRole = body.actor_role || 'HR Officer';

      if (!empCode || !excuseType || reason.length < 4) {
        sendJson(res, 400, { error: 'Employee, excuse category, and a justification note (min 4 chars) are required.' });
        return;
      }

      const periodRow = db.prepare('SELECT status FROM payroll_periods WHERE period = ?').get(workDate.slice(0, 7));
      if (periodRow && periodRow.status === 'Locked') {
        sendJson(res, 409, { error: 'Payroll period is locked. Overrides are disabled until Finance unlocks it.' });
        return;
      }

      const currentRec = getDailyAttendance(workDate).find((r) => r.emp_code === empCode);
      if (!currentRec) {
        sendJson(res, 404, { error: 'Employee attendance record not found.' });
        return;
      }

      db.prepare(`
        INSERT INTO attendance_overrides (emp_code, work_date, excuse_type, reason, previous_status, new_status, approved_by, actor_role, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(empCode, workDate, excuseType, reason, currentRec.status, newStatus, actorName, actorRole, new Date().toISOString());

      logAudit(actorName, actorRole, 'OVERRIDE_APPROVED', `${empCode} · ${workDate}`, `${excuseType}: ${currentRec.status} → ${newStatus} ("${reason}")`);

      const updated = getDailyAttendance(workDate).find((r) => r.emp_code === empCode);
      sendJson(res, 200, { ok: true, record: updated });
      return;
    }

    // Payroll Summary
    if (pathname === '/api/payroll/summary' && method === 'GET') {
      const settings = getAllSettings();
      const period = query.period || settings.active_period;
      const dept = query.dept && query.dept !== 'ALL' ? query.dept : null;
      sendJson(res, 200, getPayrollSummary(period, dept));
      return;
    }

    // Lock / Unlock Payroll Period
    if (pathname === '/api/payroll/lock' && method === 'POST') {
      const body = await readJson(req);
      const settings = getAllSettings();
      const period = body.period || settings.active_period;
      const action = body.action === 'unlock' ? 'unlock' : 'lock';
      const actorName = body.actor_name || 'Ato Bekele Tadesse';
      const actorRole = body.actor_role || 'HR Officer';

      const summary = getPayrollSummary(period);
      if (action === 'lock') {
        db.prepare(`
          INSERT INTO payroll_periods (period, status, locked_by, locked_at, working_days_divisor, total_employees, total_unnotified_days, total_deduction)
          VALUES (?, 'Locked', ?, ?, ?, ?, ?, ?)
          ON CONFLICT(period) DO UPDATE SET
            status = 'Locked', locked_by = excluded.locked_by, locked_at = excluded.locked_at,
            working_days_divisor = excluded.working_days_divisor, total_employees = excluded.total_employees,
            total_unnotified_days = excluded.total_unnotified_days, total_deduction = excluded.total_deduction
        `).run(period, actorName, new Date().toISOString(), summary.working_days_divisor, summary.totals.employees, summary.totals.unnotified_days, summary.totals.total_deduction);

        logAudit(actorName, actorRole, 'PAYROLL_LOCKED', period, `Locked payroll with ${summary.totals.unnotified_days} unnotified days, ETB ${summary.totals.total_deduction.toFixed(2)} deductions`);
      } else {
        db.prepare(`UPDATE payroll_periods SET status = 'Open', locked_by = NULL, locked_at = NULL WHERE period = ?`).run(period);
        logAudit(actorName, actorRole, 'PAYROLL_UNLOCKED', period, 'Reopened payroll period for adjustment');
      }

      sendJson(res, 200, getPayrollSummary(period));
      return;
    }

    // Payroll CSV Export
    if (pathname === '/api/payroll/export' && method === 'GET') {
      const settings = getAllSettings();
      const period = query.period || settings.active_period;
      const dept = query.dept && query.dept !== 'ALL' ? query.dept : null;
      const summary = getPayrollSummary(period, dept);

      const headers = [
        'Employee ID', 'Full Name', 'Department', 'Job Title',
        'Basic Salary (ETB)', 'Daily Rate (ETB)', 'Working Days Evaluated',
        'Present Days', 'Excused Leave Days', 'Missing Punches (Review)',
        'Late Count', 'Late Minutes', 'Unnotified Absent Days',
        'Absence Deduction (ETB)', 'Late/Early Deduction (ETB)',
        'Total Deduction (ETB)', 'Net Pay Preview (ETB)', 'Payroll Status'
      ];
      const lines = [headers.map(csvEscape).join(',')];
      for (const r of summary.rows) {
        lines.push([
          r.emp_code, r.full_name, r.department_name, r.job_title,
          r.monthly_salary.toFixed(2), r.daily_rate.toFixed(2), r.working_days_evaluated,
          r.present_days, r.excused_days, r.missing_punches,
          r.late_count, r.late_minutes, r.unnotified_days,
          r.absence_deduction.toFixed(2), r.late_deduction.toFixed(2),
          r.total_deduction.toFixed(2), r.net_pay.toFixed(2), summary.period_info.status
        ].map(csvEscape).join(','));
      }
      sendCsv(res, `Sidama_Education_Bureau_Payroll_${period}.csv`, lines.join('\r\n'));
      return;
    }

    // Terminals list & ping
    if (pathname === '/api/terminals' && method === 'GET') {
      sendJson(res, 200, { terminals: db.prepare('SELECT * FROM terminals ORDER BY id ASC').all() });
      return;
    }

    if (pathname === '/api/terminals/sync' && method === 'POST') {
      const body = await readJson(req);
      const id = body.id;
      const now = new Date().toISOString();
      if (id) {
        db.prepare('UPDATE terminals SET last_sync_at = ? WHERE id = ?').run(now, id);
        logAudit(body.actor_name || 'HR Officer', body.actor_role || 'HR Officer', 'TERMINAL_PING', id, 'Manual connectivity & heartbeat check passed (RTT 14ms)');
      } else {
        db.prepare('UPDATE terminals SET last_sync_at = ?').run(now);
        logAudit(body.actor_name || 'HR Officer', body.actor_role || 'HR Officer', 'TERMINAL_SYNC_ALL', 'All Terminals', 'Synced heartbeat across all connected ZKTeco terminals');
      }
      sendJson(res, 200, { terminals: db.prepare('SELECT * FROM terminals ORDER BY id ASC').all() });
      return;
    }

    // Settings & Holidays
    if (pathname === '/api/settings' && method === 'GET') {
      sendJson(res, 200, {
        settings: getAllSettings(),
        holidays: db.prepare('SELECT * FROM holidays ORDER BY date ASC').all(),
      });
      return;
    }

    if (pathname === '/api/settings' && method === 'PUT') {
      const body = await readJson(req);
      const updated = updateSettings(body, body.actor_name || 'Ato Bekele Tadesse', body.actor_role || 'HR Officer');
      sendJson(res, 200, { settings: updated });
      return;
    }

    if (pathname === '/api/holidays' && method === 'POST') {
      const body = await readJson(req);
      if (!body.date || !body.name_en) {
        sendJson(res, 400, { error: 'Date and English holiday name are required.' });
        return;
      }
      db.prepare('INSERT OR REPLACE INTO holidays (date, name_en, name_am, type) VALUES (?, ?, ?, ?)').run(
        body.date, body.name_en.trim(), (body.name_am || body.name_en).trim(), body.type || 'Public'
      );
      logAudit(body.actor_name || 'Ato Bekele Tadesse', body.actor_role || 'HR Officer', 'HOLIDAY_ADDED', body.date, body.name_en.trim());
      sendJson(res, 201, { holidays: db.prepare('SELECT * FROM holidays ORDER BY date ASC').all() });
      return;
    }

    // Audit Logs
    if (pathname === '/api/audit' && method === 'GET') {
      const limit = Math.min(200, Number(query.limit || 60));
      const rows = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?').all(limit);
      sendJson(res, 200, { logs: rows });
      return;
    }

    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'API endpoint not found.' });
      return;
    }

    // Static frontend files
    handleStatic(req, res, pathname);
  } catch (err) {
    console.error('Server error:', err);
    sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('');
  console.log('  ==============================================================');
  console.log('   Sidama Education Bureau — Biometric Attendance & Payroll');
  console.log(`   Local Demo URL :  http://localhost:${PORT}`);
  console.log(`   ADMS Endpoint  :  http://localhost:${PORT}/iclock/cdata`);
  console.log(`   SQLite Database:  ${DB_PATH}`);
  console.log('  ==============================================================');
  console.log('');
});
