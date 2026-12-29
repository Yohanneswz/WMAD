'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'seb_attendance.db');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

// Deterministic PRNG so the 175-employee dataset is rich, balanced, and reproducible
function createRng(seed) {
  let s = seed >>> 0;
  return function next() {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function isoDate(y, m, d) {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function isWeekend(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow === 0 || dow === 6;
}

function timeToMinutes(hhmm) {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function minutesToTime(total) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(total)));
  return `${pad2(Math.floor(clamped / 60))}:${pad2(clamped % 60)}`;
}

// Compute working days in a YYYY-MM period up to maxDate (inclusive)
function getWorkingDaysInPeriod(period, holidaysSet, maxDate = null) {
  const [year, month] = period.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const out = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const ds = isoDate(year, month, d);
    if (maxDate && ds > maxDate) break;
    if (isWeekend(ds)) continue;
    if (holidaysSet.has(ds)) continue;
    out.push(ds);
  }
  return out;
}

// Demo anchor: current local working date (falls back to previous Friday if weekend)
function getTodayWorkingDate() {
  const now = new Date();
  // Use 2026-12-23 (Wednesday) if system clock matches, otherwise nearest weekday
  let y = now.getFullYear();
  let m = now.getMonth() + 1;
  let d = now.getDate();
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  if (dow === 6) dt.setUTCDate(dt.getUTCDate() - 1);
  if (dow === 0) dt.setUTCDate(dt.getUTCDate() - 2);
  return isoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name_en TEXT NOT NULL,
      name_am TEXT NOT NULL,
      head_name TEXT NOT NULL,
      building TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      emp_code TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      gender TEXT NOT NULL,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      job_title TEXT NOT NULL,
      monthly_salary REAL NOT NULL,
      phone TEXT NOT NULL,
      biometric_enrolled INTEGER NOT NULL DEFAULT 1,
      rfid_card TEXT,
      enrollment_method TEXT NOT NULL DEFAULT 'Fingerprint + Face',
      status TEXT NOT NULL DEFAULT 'Active',
      hired_date TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS terminals (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      model TEXT NOT NULL,
      location TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      port INTEGER NOT NULL DEFAULT 4370,
      protocol TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Online',
      log_count INTEGER NOT NULL DEFAULT 0,
      log_capacity INTEGER NOT NULL DEFAULT 100000,
      firmware TEXT NOT NULL,
      ups_status TEXT NOT NULL DEFAULT 'AC Power (Battery 100%)',
      last_sync_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS holidays (
      date TEXT PRIMARY KEY,
      name_en TEXT NOT NULL,
      name_am TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'Public'
    );

    CREATE TABLE IF NOT EXISTS raw_punches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      emp_code TEXT NOT NULL REFERENCES employees(emp_code),
      punch_date TEXT NOT NULL,
      punch_time TEXT NOT NULL,
      punch_type TEXT NOT NULL,
      terminal_id TEXT NOT NULL,
      verify_mode TEXT NOT NULL DEFAULT 'Fingerprint',
      source TEXT NOT NULL DEFAULT 'TERMINAL',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_punches_date ON raw_punches(punch_date);
    CREATE INDEX IF NOT EXISTS idx_punches_emp_date ON raw_punches(emp_code, punch_date);

    CREATE TABLE IF NOT EXISTS attendance_overrides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      emp_code TEXT NOT NULL REFERENCES employees(emp_code),
      work_date TEXT NOT NULL,
      excuse_type TEXT NOT NULL,
      reason TEXT NOT NULL,
      previous_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      approved_by TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_overrides_emp_date ON attendance_overrides(emp_code, work_date);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payroll_periods (
      period TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'Open',
      locked_by TEXT,
      locked_at TEXT,
      working_days_divisor INTEGER NOT NULL DEFAULT 22,
      total_employees INTEGER,
      total_unnotified_days REAL,
      total_deduction REAL
    );
  `);
}

function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function getAllSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const obj = {};
  for (const r of rows) obj[r.key] = r.value;
  return {
    bureau_name_en: obj.bureau_name_en || 'Sidama Education Bureau',
    bureau_name_am: obj.bureau_name_am || 'ሲዳማ ትምህርት ቢሮ',
    shift_mode: obj.shift_mode || 'split',
    morning_start: obj.morning_start || '08:30',
    morning_end: obj.morning_end || '12:30',
    afternoon_start: obj.afternoon_start || '13:30',
    afternoon_end: obj.afternoon_end || '17:30',
    single_start: obj.single_start || '08:30',
    single_end: obj.single_end || '17:00',
    grace_minutes: Number(obj.grace_minutes ?? 15),
    working_days_divisor: Number(obj.working_days_divisor ?? 22),
    hours_per_day: Number(obj.hours_per_day ?? 8),
    deduct_late: obj.deduct_late === '1',
    deduct_early: obj.deduct_early === '1',
    late_penalty_threshold_min: Number(obj.late_penalty_threshold_min ?? 0),
    active_date: obj.active_date || getTodayWorkingDate(),
    active_period: obj.active_period || getTodayWorkingDate().slice(0, 7),
  };
}

function updateSettings(patch, actorName = 'HR Officer', actorRole = 'HR Officer') {
  const allowed = [
    'shift_mode', 'morning_start', 'morning_end', 'afternoon_start', 'afternoon_end',
    'single_start', 'single_end', 'grace_minutes', 'working_days_divisor', 'hours_per_day',
    'deduct_late', 'deduct_early', 'late_penalty_threshold_min'
  ];
  const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  const changes = [];
  for (const key of allowed) {
    if (patch[key] !== undefined) {
      let val = patch[key];
      if (typeof val === 'boolean') val = val ? '1' : '0';
      stmt.run(key, String(val));
      changes.push(`${key}=${val}`);
    }
  }
  if (changes.length) {
    logAudit(actorName, actorRole, 'SETTINGS_UPDATED', 'Payroll & Shift Policy', changes.join(', '));
  }
  return getAllSettings();
}

function logAudit(actorName, actorRole, action, target, details) {
  db.prepare(
    'INSERT INTO audit_logs (actor_name, actor_role, action, target, details, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(actorName, actorRole, action, target, details, new Date().toISOString());
}

function seedIfEmpty() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM employees').get().c;
  if (count > 0) return;

  const activeDate = getTodayWorkingDate();
  const activePeriod = activeDate.slice(0, 7);
  const year = Number(activePeriod.slice(0, 4));
  const rng = createRng(20261223);

  const insertSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
  const defaultSettings = {
    bureau_name_en: 'Sidama Education Bureau',
    bureau_name_am: 'ሲዳማ ትምህርት ቢሮ',
    shift_mode: 'split',
    morning_start: '08:30',
    morning_end: '12:30',
    afternoon_start: '13:30',
    afternoon_end: '17:30',
    single_start: '08:30',
    single_end: '17:00',
    grace_minutes: '15',
    working_days_divisor: '22',
    hours_per_day: '8',
    deduct_late: '0',
    deduct_early: '0',
    late_penalty_threshold_min: '0',
    active_date: activeDate,
    active_period: activePeriod,
  };
  for (const [k, v] of Object.entries(defaultSettings)) insertSetting.run(k, v);

  // Departments totaling 175 staff
  const departments = [
    { code: 'HRA', name_en: 'HR & Administration', name_am: 'የሰው ሀብትና አስተዳደር', head_name: 'Ato Bekele Tadesse', building: 'Main Block — Fl. 1', count: 32 },
    { code: 'FIN', name_en: 'Finance & Procurement', name_am: 'ፋይናንስና ግዥ', head_name: 'W/ro Tigist Kebede', building: 'Main Block — Fl. 2', count: 26 },
    { code: 'CUR', name_en: 'Curriculum & Pedagogy', name_am: 'ሥርዓተ ትምህርት', head_name: 'Ato Kura Wotango', building: 'Main Block — Fl. 3', count: 38 },
    { code: 'SUP', name_en: 'School Supervision', name_am: 'የትምህርት ቤቶች ቁጥጥር', head_name: 'Ato Dawit Alemu', building: 'Annex Block — Fl. 1', count: 34 },
    { code: 'EXM', name_en: 'Examinations & Assessment', name_am: 'ፈተናና ምዘና', head_name: 'W/ro Mekdes Girma', building: 'Annex Block — Fl. 2', count: 24 },
    { code: 'ICT', name_en: 'ICT & Data Management', name_am: 'ኢንፎርሜሽን ቴክኖሎጂ', head_name: 'Ato Yonas Worku', building: 'Main Block — Ground', count: 21 },
  ];

  const insertDept = db.prepare(
    'INSERT INTO departments (code, name_en, name_am, head_name, building) VALUES (?, ?, ?, ?, ?)'
  );
  const deptIds = {};
  for (const d of departments) {
    const info = insertDept.run(d.code, d.name_en, d.name_am, d.head_name, d.building);
    deptIds[d.code] = Number(info.lastInsertRowid);
  }

  // Terminals
  const nowIso = new Date().toISOString();
  const insertTerm = db.prepare(
    `INSERT INTO terminals (id, name, model, location, ip_address, port, protocol, status, log_count, log_capacity, firmware, ups_status, last_sync_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertTerm.run(
    'TERM-01', 'Main Entrance — East', 'ZKTeco SpeedFace-V5L', 'Main Block Lobby',
    '192.168.10.21', 4370, 'ADMS Push (HTTP)', 'Online', 4812, 100000, 'Ver 6.60.1', 'AC Power (Battery 100%)', nowIso
  );
  insertTerm.run(
    'TERM-02', 'Annex Entrance — West', 'ZKTeco K50', 'Annex Block Corridor',
    '192.168.10.22', 4370, 'TCP Pull (pyzk)', 'Online', 2194, 50000, 'Ver 6.54.3', 'AC Power (Battery 98%)', nowIso
  );

  // Ethiopian Public Holidays
  const insertHoliday = db.prepare(
    'INSERT INTO holidays (date, name_en, name_am, type) VALUES (?, ?, ?, ?)'
  );
  const holidays = [
    [`${year}-01-07`, 'Ethiopian Christmas (Genna)', 'የገና በዓል', 'Public'],
    [`${year}-01-19`, 'Ethiopian Epiphany (Timket)', 'የጥምቀት በዓል', 'Public'],
    [`${year}-03-02`, 'Adwa Victory Day', 'የአድዋ ድል በዓል', 'Public'],
    [`${year}-05-01`, 'International Labor Day', 'የሠራተኞች ቀን', 'Public'],
    [`${year}-05-05`, 'Patriots Victory Day', 'የአርበኞች ቀን', 'Public'],
    [`${year}-05-28`, 'Derg Downfall Day', 'ግንቦት 20', 'Public'],
    [`${year}-09-11`, 'Ethiopian New Year (Enkutatash)', 'እንቁጣጣሽ', 'Public'],
    [`${year}-09-27`, 'Finding of the True Cross (Meskel)', 'የመስቀል በዓል', 'Public'],
  ];
  // Add one realistic December holiday so users see holiday handling if viewing Dec
  // (Keep weekdays realistic for payroll demo)
  for (const h of holidays) insertHoliday.run(...h);

  // Authentic Ethiopian & Sidama name pools
  const maleFirst = [
    'Abebe', 'Dawit', 'Bereket', 'Tewodros', 'Samuel', 'Fikadu', 'Wondimu', 'Yonas',
    'Kifle', 'Gashaw', 'Alemayehu', 'Demeke', 'Habtamu', 'Elias', 'Solomon', 'Tariku',
    'Kura', 'Dagne', 'Lelisa', 'Birhanu', 'Hagos', 'Lemma', 'Amanuel', 'Nigatu', 'Basha',
    'Melaku', 'Tesfaye', 'Girma', 'Mulugeta', 'Sisay', 'Getachew', 'Tsegaye', 'Belay',
    'Kassahun', 'Zewdu', 'Biniyam', 'Nahom', 'Eyob', 'Natnael', 'Henok', 'Ashenafi', 'Dereje',
    'Mekonnen', 'Negash', 'Endale', 'Shimelis', 'Dinku', 'Temesgen', 'Wossen', 'Fitsum'
  ];
  const femaleFirst = [
    'Tsehaynesh', 'Mekdes', 'Tigist', 'Aster', 'Hiwot', 'Rahel', 'Selamawit', 'Birtukan',
    'Meseret', 'Genet', 'Marta', 'Tadelech', 'Kidist', 'Tizita', 'Woynitu', 'Hirut',
    'Tseganesh', 'Almaz', 'Etenesh', 'Frehiwot', 'Saba', 'Lydia', 'Bethlehem', 'Hanna',
    'Mahlet', 'Rediet', 'Kalkidan', 'Yordanos', 'Meron', 'Samrawit', 'Netsanet', 'Beza',
    'Aynalem', 'Zebiba', 'Yeshi', 'Worknesh', 'Emebet', 'Tsehay', 'Alem', 'Saron'
  ];
  const lastNames = [
    'Bekele', 'Tadesse', 'Alemu', 'Girma', 'Desta', 'Kebede', 'Haile', 'Yohannes',
    'Mamo', 'Solomon', 'Tesfaye', 'Mengistu', 'Tsegaye', 'Assefa', 'Worku', 'Gebre',
    'Woldemariam', 'Shiferaw', 'Negash', 'Lema', 'Kassahun', 'Ayele', 'Fesseha', 'Abera',
    'Dinku', 'Geremew', 'Belay', 'Regassa', 'Hailu', 'Bulti', 'Wotango', 'Bonso', 'Hirpa',
    'Tola', 'Bariso', 'Gosa', 'Kassa', 'Shanko', 'Daka', 'Wote', 'Tulu', 'Woldie', 'Moges',
    'Berhanu', 'Dejene', 'Fikre', 'Tolosa', 'Zeleke', 'Tefera', 'Beshir', 'Gadissa'
  ];

  const titlesByDept = {
    HRA: ['HR Specialist', 'Records Officer', 'Administrative Assistant', 'Fleet Coordinator', 'Receptionist', 'Senior HR Officer'],
    FIN: ['Senior Accountant', 'Procurement Officer', 'Budget Analyst', 'Cashier', 'Internal Auditor', 'Payroll Clerk'],
    CUR: ['Curriculum Expert', 'Pedagogy Specialist', 'Textbook Editor', 'Mother-Tongue Specialist', 'Quality Officer', 'Senior Educator'],
    SUP: ['School Supervisor', 'Inspection Officer', 'Woreda Liaison Officer', 'Field Coordinator', 'Compliance Analyst'],
    EXM: ['Assessment Officer', 'Exam Logistics Officer', 'Statistical Analyst', 'Print Coordinator', 'Certification Clerk'],
    ICT: ['System Administrator', 'Database Officer', 'Network Technician', 'EMIS Data Analyst', 'Support Engineer'],
  };

  const insertEmp = db.prepare(
    `INSERT INTO employees (emp_code, full_name, gender, department_id, job_title, monthly_salary, phone, biometric_enrolled, rfid_card, enrollment_method, status, hired_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const employees = [];
  let empIdx = 1;
  const usedNames = new Set();

  for (const dept of departments) {
    for (let i = 0; i < dept.count; i++) {
      const code = `SEB-${String(empIdx).padStart(4, '0')}`;
      const isFemale = rng() < 0.44;
      let fullName = '';
      for (let attempt = 0; attempt < 20; attempt++) {
        const fn = isFemale
          ? femaleFirst[Math.floor(rng() * femaleFirst.length)]
          : maleFirst[Math.floor(rng() * maleFirst.length)];
        const ln = lastNames[Math.floor(rng() * lastNames.length)];
        fullName = `${fn} ${ln}`;
        if (!usedNames.has(fullName)) {
          usedNames.add(fullName);
          break;
        }
      }
      const titles = titlesByDept[dept.code];
      const title = titles[i % titles.length];
      const salarySteps = [5800, 6950, 7800, 8950, 10200, 11400, 12800, 14500, 16200, 18400];
      const salary = salarySteps[Math.floor(rng() * salarySteps.length)];
      const phone = `09${String(11 + Math.floor(rng() * 88))}-${String(100 + Math.floor(rng() * 899))}-${String(1000 + Math.floor(rng() * 8999))}`;
      const hasRfidOnly = empIdx % 29 === 0;
      const enrollmentMethod = hasRfidOnly ? 'RFID Card (Backup)' : (empIdx % 3 === 0 ? 'Fingerprint + Face' : 'Dual Fingerprint');
      const rfidCard = `RF-${String(4000 + empIdx)}`;
      const hireYear = 2016 + Math.floor(rng() * 9);
      const hireMonth = 1 + Math.floor(rng() * 12);
      const hireDay = 1 + Math.floor(rng() * 27);
      const hiredDate = isoDate(hireYear, hireMonth, hireDay);

      insertEmp.run(
        code, fullName, isFemale ? 'F' : 'M', deptIds[dept.code], title,
        salary, phone, 1, rfidCard, enrollmentMethod, 'Active', hiredDate
      );
      employees.push({
        emp_code: code,
        full_name: fullName,
        dept_code: dept.code,
        dept_name: dept.name_en,
        terminal_id: (dept.code === 'SUP' || dept.code === 'EXM') ? 'TERM-02' : 'TERM-01',
        verify_mode: hasRfidOnly ? 'RFID Card' : (empIdx % 3 === 0 ? 'Face' : 'Fingerprint'),
        salary,
      });
      empIdx++;
    }
  }

  // Build raw punches + realistic exceptions across the month up to activeDate
  const holidaysSet = new Set(holidays.map((h) => h[0]));
  const workingDays = getWorkingDaysInPeriod(activePeriod, holidaysSet, activeDate);

  const insertPunch = db.prepare(
    `INSERT INTO raw_punches (emp_code, punch_date, punch_time, punch_type, terminal_id, verify_mode, source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertOverride = db.prepare(
    `INSERT INTO attendance_overrides (emp_code, work_date, excuse_type, reason, previous_status, new_status, approved_by, actor_role, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const excuseReasons = [
    ['Field Mission', 'Official woreda school supervision deployment (Ref #SUP-2026-114)'],
    ['Sick Leave', 'Medical certificate submitted from Hawassa Referral Hospital'],
    ['Annual Leave', 'Approved civil service annual leave balance deduction'],
    ['Official Training', 'Ministry of Education curriculum workshop — Adama'],
    ['Approved Permission', 'Short personal leave cleared by department head'],
  ];

  // Give a few employees consistent attendance profiles so payroll looks genuinely realistic
  const frequentAbsentees = new Set(['SEB-0014', 'SEB-0039', 'SEB-0067', 'SEB-0102', 'SEB-0128', 'SEB-0155']);
  const frequentLate = new Set(['SEB-0008', 'SEB-0023', 'SEB-0054', 'SEB-0089', 'SEB-0117', 'SEB-0141', 'SEB-0166']);

  db.exec('BEGIN TRANSACTION;');
  try {
    for (let dayIdx = 0; dayIdx < workingDays.length; dayIdx++) {
      const workDate = workingDays[dayIdx];
      const isToday = workDate === activeDate;

      for (let eIdx = 0; eIdx < employees.length; eIdx++) {
        const emp = employees[eIdx];
        const r = rng();

        let outcome = 'PRESENT';
        if (isToday) {
          // Tuned realistic distribution for tomorrow's demo day (out of 175)
          if (eIdx < 11 && frequentAbsentees.has(emp.emp_code)) {
            outcome = 'ABSENT';
          } else if (eIdx < 17 && frequentLate.has(emp.emp_code)) {
            outcome = 'LATE';
          } else if (r < 0.055) {
            outcome = 'UNNOTIFIED';
          } else if (r < 0.105) {
            outcome = 'EXCUSED';
          } else if (r < 0.14) {
            outcome = 'MISSING_PUNCH';
          } else if (r < 0.22) {
            outcome = 'LATE';
          } else if (r < 0.25) {
            outcome = 'EARLY_LEAVE';
          } else {
            outcome = 'PRESENT';
          }
        } else {
          // Historical working days
          if (frequentAbsentees.has(emp.emp_code) && r < 0.30) {
            outcome = 'UNNOTIFIED';
          } else if (frequentLate.has(emp.emp_code) && r < 0.42) {
            outcome = 'LATE';
          } else if (r < 0.025) {
            outcome = 'UNNOTIFIED';
          } else if (r < 0.06) {
            outcome = 'EXCUSED';
          } else if (r < 0.075) {
            outcome = 'MISSING_PUNCH';
          } else if (r < 0.14) {
            outcome = 'LATE';
          } else if (r < 0.16) {
            outcome = 'EARLY_LEAVE';
          } else {
            outcome = 'PRESENT';
          }
        }

        const tsBase = `${workDate}T`;
        if (outcome === 'ABSENT' || outcome === 'UNNOTIFIED') {
          continue; // No punches at all
        }

        if (outcome === 'EXCUSED') {
          const [excType, excReason] = excuseReasons[Math.floor(rng() * excuseReasons.length)];
          insertOverride.run(
            emp.emp_code, workDate, excType, excReason,
            'UNNOTIFIED_ABSENCE', 'EXCUSED_LEAVE',
            'Ato Bekele Tadesse', 'HR Officer', `${tsBase}10:15:00.000Z`
          );
          continue;
        }

        // Morning IN
        let inMin = 8 * 60 + 5 + Math.floor(rng() * 34); // 08:05 - 08:39
        if (outcome === 'LATE') {
          inMin = 8 * 60 + 48 + Math.floor(rng() * 52); // 08:48 - 09:40
        }
        const mIn = minutesToTime(inMin);
        insertPunch.run(emp.emp_code, workDate, mIn, 'CHECK_IN', emp.terminal_id, emp.verify_mode, 'TERMINAL', `${tsBase}${mIn}:12.000Z`);

        // Morning OUT (lunch) — slightly varied
        const mOutMin = 12 * 60 + 26 + Math.floor(rng() * 14);
        const mOut = minutesToTime(mOutMin);
        if (outcome !== 'MISSING_PUNCH') {
          insertPunch.run(emp.emp_code, workDate, mOut, 'BREAK_OUT', emp.terminal_id, emp.verify_mode, 'TERMINAL', `${tsBase}${mOut}:08.000Z`);
          // Afternoon IN
          const aInMin = 13 * 60 + 18 + Math.floor(rng() * 20);
          const aIn = minutesToTime(aInMin);
          insertPunch.run(emp.emp_code, workDate, aIn, 'BREAK_IN', emp.terminal_id, emp.verify_mode, 'TERMINAL', `${tsBase}${aIn}:04.000Z`);
          // Afternoon OUT (normal departures 17:30 - 17:52 so only true early exits flag)
          let aOutMin = 17 * 60 + 30 + Math.floor(rng() * 23);
          if (outcome === 'EARLY_LEAVE') {
            aOutMin = 15 * 60 + 40 + Math.floor(rng() * 65); // 15:40 - 16:45
          }
          const aOut = minutesToTime(aOutMin);
          insertPunch.run(emp.emp_code, workDate, aOut, 'CHECK_OUT', emp.terminal_id, emp.verify_mode, 'TERMINAL', `${tsBase}${aOut}:31.000Z`);
        }
      }
    }

    // Ensure payroll period row exists
    db.prepare(
      'INSERT INTO payroll_periods (period, status, working_days_divisor) VALUES (?, ?, ?)'
    ).run(activePeriod, 'Open', 22);

    // Seed realistic initial audit logs
    const seedAudits = [
      ['System Sync Bridge', 'ADMS Service', 'TERMINAL_SYNC', 'TERM-01 (Main Entrance)', 'Auto-synced 318 verified punches over LAN'],
      ['Ato Bekele Tadesse', 'HR Officer', 'LEAVE_APPROVED', 'SEB-0041', 'Field Mission clearance approved for school supervision'],
      ['W/ro Tigist Kebede', 'Dept Head', 'EXCEPTION_SUBMITTED', 'SEB-0027', 'Requested review for missing evening check-out scan'],
      ['System Scheduler', 'Policy Engine', 'DAILY_EVAL', activeDate, 'Evaluated 175 employee schedules against Split-Shift policy'],
    ];
    for (let i = 0; i < seedAudits.length; i++) {
      const [actor, role, action, target, details] = seedAudits[i];
      const dt = new Date(Date.now() - (seedAudits.length - i) * 36 * 60000).toISOString();
      db.prepare(
        'INSERT INTO audit_logs (actor_name, actor_role, action, target, details, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(actor, role, action, target, details, dt);
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

// Compute single employee daily status from raw punches + latest override + active policy
function evaluateEmployeeDay(emp, workDate, punches, override, settings, holidaysMap) {
  const weekend = isWeekend(workDate);
  const holiday = holidaysMap.get(workDate) || null;
  const sorted = [...punches].sort((a, b) => a.punch_time.localeCompare(b.punch_time));

  const firstPunch = sorted[0] || null;
  const lastPunch = sorted.length > 1 ? sorted[sorted.length - 1] : null;
  const punchCount = sorted.length;

  let shiftStart = settings.shift_mode === 'split' ? settings.morning_start : settings.single_start;
  let shiftEnd = settings.shift_mode === 'split' ? settings.afternoon_end : settings.single_end;
  const startMin = timeToMinutes(shiftStart);
  const endMin = timeToMinutes(shiftEnd);

  let lateMinutes = 0;
  let earlyMinutes = 0;
  let workedMinutes = 0;
  let morningPresent = false;
  let afternoonPresent = false;

  if (firstPunch) {
    const inM = timeToMinutes(firstPunch.punch_time);
    if (inM > startMin + settings.grace_minutes) {
      lateMinutes = inM - startMin;
    }
    morningPresent = inM < 13 * 60;
  }
  if (lastPunch) {
    const outM = timeToMinutes(lastPunch.punch_time);
    if (outM < endMin) {
      earlyMinutes = endMin - outM;
    }
    afternoonPresent = outM >= 13 * 60 + 10;
    const rawSpan = outM - timeToMinutes(firstPunch.punch_time);
    workedMinutes = settings.shift_mode === 'split' && rawSpan > 300 ? Math.max(0, rawSpan - 60) : Math.max(0, rawSpan);
  }

  let computedStatus = 'PRESENT';
  if (holiday || weekend) {
    computedStatus = 'HOLIDAY';
  } else if (punchCount === 0) {
    computedStatus = 'UNNOTIFIED_ABSENCE';
  } else if (punchCount === 1) {
    computedStatus = 'MISSING_PUNCH';
  } else if (settings.shift_mode === 'split' && morningPresent && !afternoonPresent) {
    computedStatus = earlyMinutes > 120 ? 'HALF_DAY_ABSENT' : 'EARLY_LEAVE';
  } else if (lateMinutes > 0) {
    computedStatus = 'LATE';
  } else if (earlyMinutes > 0) {
    computedStatus = 'EARLY_LEAVE';
  } else {
    computedStatus = 'PRESENT';
  }

  const finalStatus = override ? override.new_status : computedStatus;
  const isDeductible =
    finalStatus === 'UNNOTIFIED_ABSENCE' ? 1.0 :
    finalStatus === 'HALF_DAY_ABSENT' ? 0.5 : 0.0;

  return {
    emp_code: emp.emp_code,
    full_name: emp.full_name,
    gender: emp.gender,
    department_id: emp.department_id,
    department_code: emp.department_code,
    department_name: emp.department_name,
    department_name_am: emp.department_name_am,
    job_title: emp.job_title,
    monthly_salary: emp.monthly_salary,
    enrollment_method: emp.enrollment_method,
    phone: emp.phone,
    work_date: workDate,
    check_in: firstPunch ? firstPunch.punch_time : null,
    check_out: lastPunch ? lastPunch.punch_time : null,
    punch_count: punchCount,
    punches: sorted,
    late_minutes: (finalStatus === 'EXCUSED_LEAVE' || finalStatus === 'HOLIDAY' || finalStatus === 'PRESENT') ? 0 : lateMinutes,
    raw_late_minutes: lateMinutes,
    early_minutes: (finalStatus === 'EXCUSED_LEAVE' || finalStatus === 'HOLIDAY' || finalStatus === 'PRESENT') ? 0 : earlyMinutes,
    worked_hours: Number((workedMinutes / 60).toFixed(2)),
    computed_status: computedStatus,
    status: finalStatus,
    deductible_days: isDeductible,
    override: override || null,
    holiday_name: holiday ? holiday.name_en : null,
  };
}

function getHolidaysMap() {
  const rows = db.prepare('SELECT * FROM holidays').all();
  const map = new Map();
  for (const r of rows) map.set(r.date, r);
  return map;
}

function getEmployeesJoined() {
  return db.prepare(`
    SELECT e.*, d.code AS department_code, d.name_en AS department_name, d.name_am AS department_name_am
    FROM employees e
    JOIN departments d ON d.id = e.department_id
    WHERE e.status = 'Active'
    ORDER BY e.emp_code ASC
  `).all();
}

function getDailyAttendance(workDate, deptCode = null) {
  const settings = getAllSettings();
  const holidaysMap = getHolidaysMap();
  const employees = getEmployeesJoined().filter((e) => !deptCode || e.department_code === deptCode);

  const punchesRows = db.prepare('SELECT * FROM raw_punches WHERE punch_date = ? ORDER BY punch_time ASC').all(workDate);
  const punchByEmp = new Map();
  for (const p of punchesRows) {
    if (!punchByEmp.has(p.emp_code)) punchByEmp.set(p.emp_code, []);
    punchByEmp.get(p.emp_code).push(p);
  }

  const overrideRows = db.prepare(
    `SELECT * FROM attendance_overrides WHERE work_date = ? ORDER BY id ASC`
  ).all(workDate);
  const overrideByEmp = new Map();
  for (const ov of overrideRows) overrideByEmp.set(ov.emp_code, ov);

  return employees.map((emp) =>
    evaluateEmployeeDay(emp, workDate, punchByEmp.get(emp.emp_code) || [], overrideByEmp.get(emp.emp_code) || null, settings, holidaysMap)
  );
}

function getDashboardSummary(workDate, deptCode = null) {
  const records = getDailyAttendance(workDate, deptCode);
  const settings = getAllSettings();
  const depts = db.prepare('SELECT * FROM departments ORDER BY id ASC').all();

  const counts = {
    total: records.length,
    PRESENT: 0,
    LATE: 0,
    EARLY_LEAVE: 0,
    MISSING_PUNCH: 0,
    HALF_DAY_ABSENT: 0,
    EXCUSED_LEAVE: 0,
    UNNOTIFIED_ABSENCE: 0,
    HOLIDAY: 0,
  };
  let estimatedDailyExposure = 0;

  for (const r of records) {
    counts[r.status] = (counts[r.status] || 0) + 1;
    if (r.deductible_days > 0) {
      estimatedDailyExposure += (r.monthly_salary / settings.working_days_divisor) * r.deductible_days;
    }
  }

  const byDept = depts.map((d) => {
    const subset = records.filter((r) => r.department_code === d.code);
    const total = subset.length;
    const present = subset.filter((r) => r.status === 'PRESENT' || r.status === 'LATE' || r.status === 'EARLY_LEAVE').length;
    const excused = subset.filter((r) => r.status === 'EXCUSED_LEAVE').length;
    const missing = subset.filter((r) => r.status === 'MISSING_PUNCH').length;
    const unnotified = subset.filter((r) => r.status === 'UNNOTIFIED_ABSENCE' || r.status === 'HALF_DAY_ABSENT').length;
    const late = subset.filter((r) => r.status === 'LATE').length;
    return {
      code: d.code,
      name_en: d.name_en,
      name_am: d.name_am,
      head_name: d.head_name,
      building: d.building,
      total,
      present,
      late,
      excused,
      missing,
      unnotified,
      attendance_rate: total > 0 ? Number(((present / total) * 100).toFixed(1)) : 0,
    };
  });

  // 7-day trend
  const holidaysSet = new Set([...getHolidaysMap().keys()]);
  const period = workDate.slice(0, 7);
  const wDays = getWorkingDaysInPeriod(period, holidaysSet, workDate).slice(-7);
  const trend = wDays.map((dStr) => {
    const recs = getDailyAttendance(dStr, deptCode);
    const attended = recs.filter((r) => r.status === 'PRESENT' || r.status === 'LATE' || r.status === 'EARLY_LEAVE').length;
    const unnotified = recs.filter((r) => r.status === 'UNNOTIFIED_ABSENCE' || r.status === 'HALF_DAY_ABSENT').length;
    const late = recs.filter((r) => r.status === 'LATE').length;
    return { date: dStr, attended, late, unnotified, total: recs.length };
  });

  const recentPunches = db.prepare(`
    SELECT p.*, e.full_name, d.code AS department_code, d.name_en AS department_name
    FROM raw_punches p
    JOIN employees e ON e.emp_code = p.emp_code
    JOIN departments d ON d.id = e.department_id
    WHERE p.punch_date = ?
    ORDER BY p.id DESC
    LIMIT 12
  `).all(workDate);

  const terminals = db.prepare('SELECT * FROM terminals ORDER BY id ASC').all();
  const recentAudit = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 8').all();
  const periodRow = db.prepare('SELECT * FROM payroll_periods WHERE period = ?').get(period);

  return {
    work_date: workDate,
    period,
    period_status: periodRow ? periodRow.status : 'Open',
    settings,
    counts,
    estimated_daily_exposure: Number(estimatedDailyExposure.toFixed(2)),
    pending_review_count: counts.UNNOTIFIED_ABSENCE + counts.MISSING_PUNCH + counts.HALF_DAY_ABSENT,
    by_department: byDept,
    trend,
    recent_punches: recentPunches,
    recent_audit: recentAudit,
    terminals,
  };
}

function getPayrollSummary(period, deptCode = null) {
  const settings = getAllSettings();
  const holidaysMap = getHolidaysMap();
  const holidaysSet = new Set([...holidaysMap.keys()]);
  const maxDate = period === settings.active_period ? settings.active_date : null;
  const workingDays = getWorkingDaysInPeriod(period, holidaysSet, maxDate);
  const employees = getEmployeesJoined().filter((e) => !deptCode || e.department_code === deptCode);

  const dateStart = `${period}-01`;
  const dateEnd = `${period}-31`;
  const punchesRows = db.prepare(
    'SELECT * FROM raw_punches WHERE punch_date BETWEEN ? AND ? ORDER BY punch_time ASC'
  ).all(dateStart, dateEnd);
  const punchesMap = new Map();
  for (const p of punchesRows) {
    const key = `${p.emp_code}|${p.punch_date}`;
    if (!punchesMap.has(key)) punchesMap.set(key, []);
    punchesMap.get(key).push(p);
  }

  const overrideRows = db.prepare(
    'SELECT * FROM attendance_overrides WHERE work_date BETWEEN ? AND ? ORDER BY id ASC'
  ).all(dateStart, dateEnd);
  const overrideMap = new Map();
  for (const ov of overrideRows) {
    overrideMap.set(`${ov.emp_code}|${ov.work_date}`, ov);
  }

  const divisor = settings.working_days_divisor;
  const hoursPerDay = settings.hours_per_day;
  const rows = [];

  let totalBaseSalary = 0;
  let totalUnnotifiedDays = 0;
  let totalDeduction = 0;
  let totalExcusedDays = 0;
  let totalMissingPunches = 0;
  let totalLateMinutes = 0;
  let affectedEmployees = 0;

  for (const emp of employees) {
    let presentDays = 0;
    let excusedDays = 0;
    let unnotifiedDays = 0;
    let missingPunches = 0;
    let lateCount = 0;
    let lateMinutesTotal = 0;
    let earlyMinutesTotal = 0;

    for (const wd of workingDays) {
      const key = `${emp.emp_code}|${wd}`;
      const ev = evaluateEmployeeDay(emp, wd, punchesMap.get(key) || [], overrideMap.get(key) || null, settings, holidaysMap);
      if (ev.status === 'PRESENT' || ev.status === 'LATE' || ev.status === 'EARLY_LEAVE') presentDays++;
      if (ev.status === 'EXCUSED_LEAVE') excusedDays++;
      if (ev.status === 'MISSING_PUNCH') missingPunches++;
      if (ev.status === 'UNNOTIFIED_ABSENCE') unnotifiedDays += 1;
      if (ev.status === 'HALF_DAY_ABSENT') unnotifiedDays += 0.5;
      if (ev.status === 'LATE') {
        lateCount++;
        lateMinutesTotal += ev.late_minutes;
      }
      if (ev.status === 'EARLY_LEAVE') {
        earlyMinutesTotal += ev.early_minutes;
      }
    }

    const dailyRate = emp.monthly_salary / divisor;
    const hourlyRate = dailyRate / hoursPerDay;
    const absenceDeduction = unnotifiedDays * dailyRate;
    const lateDeduction = settings.deduct_late
      ? (Math.max(0, lateMinutesTotal - settings.late_penalty_threshold_min) / 60) * hourlyRate
      : 0;
    const earlyDeduction = settings.deduct_early
      ? (earlyMinutesTotal / 60) * hourlyRate
      : 0;
    const rowDeduction = Math.min(emp.monthly_salary, absenceDeduction + lateDeduction + earlyDeduction);
    const netPay = emp.monthly_salary - rowDeduction;

    totalBaseSalary += emp.monthly_salary;
    totalUnnotifiedDays += unnotifiedDays;
    totalDeduction += rowDeduction;
    totalExcusedDays += excusedDays;
    totalMissingPunches += missingPunches;
    totalLateMinutes += lateMinutesTotal;
    if (rowDeduction > 0) affectedEmployees++;

    rows.push({
      emp_code: emp.emp_code,
      full_name: emp.full_name,
      department_code: emp.department_code,
      department_name: emp.department_name,
      job_title: emp.job_title,
      monthly_salary: Number(emp.monthly_salary.toFixed(2)),
      daily_rate: Number(dailyRate.toFixed(2)),
      working_days_evaluated: workingDays.length,
      present_days: presentDays,
      excused_days: excusedDays,
      missing_punches: missingPunches,
      late_count: lateCount,
      late_minutes: lateMinutesTotal,
      unnotified_days: unnotifiedDays,
      absence_deduction: Number(absenceDeduction.toFixed(2)),
      late_deduction: Number((lateDeduction + earlyDeduction).toFixed(2)),
      total_deduction: Number(rowDeduction.toFixed(2)),
      net_pay: Number(netPay.toFixed(2)),
    });
  }

  let periodRow = db.prepare('SELECT * FROM payroll_periods WHERE period = ?').get(period);
  if (!periodRow) {
    db.prepare('INSERT INTO payroll_periods (period, status, working_days_divisor) VALUES (?, ?, ?)').run(period, 'Open', divisor);
    periodRow = db.prepare('SELECT * FROM payroll_periods WHERE period = ?').get(period);
  }

  return {
    period,
    period_info: periodRow,
    settings,
    working_days_evaluated: workingDays.length,
    working_days_divisor: divisor,
    totals: {
      employees: rows.length,
      affected_employees: affectedEmployees,
      base_salary: Number(totalBaseSalary.toFixed(2)),
      unnotified_days: Number(totalUnnotifiedDays.toFixed(1)),
      excused_days: totalExcusedDays,
      missing_punches: totalMissingPunches,
      late_minutes: totalLateMinutes,
      total_deduction: Number(totalDeduction.toFixed(2)),
      net_payroll: Number((totalBaseSalary - totalDeduction).toFixed(2)),
    },
    rows,
  };
}

initSchema();
seedIfEmpty();

module.exports = {
  db,
  DB_PATH,
  getAllSettings,
  updateSettings,
  logAudit,
  getTodayWorkingDate,
  getHolidaysMap,
  getEmployeesJoined,
  getDailyAttendance,
  getDashboardSummary,
  getPayrollSummary,
  getWorkingDaysInPeriod,
  evaluateEmployeeDay,
};
