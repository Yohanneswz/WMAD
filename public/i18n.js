'use strict';

window.I18N = {
  en: {
    bureauName: 'Sidama Education Bureau',
    systemSub: 'Attendance & Payroll',
    navOperations: 'Operations',
    navManagement: 'Management',
    navOverview: 'Overview',
    navAttendance: 'Attendance',
    navTerminal: 'Terminal',
    navPayroll: 'Payroll',
    navEmployees: 'Employees',
    navSettings: 'Settings',
    activeRole: 'Active Role',
    simulateScan: 'Record scan',
    terminalsOnline: 'online',
    present: 'Present',
    late: 'Late',
    earlyLeave: 'Early Leave',
    missingPunch: 'Missing Punch',
    halfDay: 'Half-Day Absent',
    excused: 'Excused Leave',
    unnotified: 'Unnotified Absent',
    holiday: 'Holiday',
    kpiPresentTitle: 'Present Today',
    kpiUnnotifiedTitle: 'Unnotified Absent',
    kpiLateTitle: 'Late Arrivals',
    kpiExposureTitle: 'Est. Daily Exposure',
    deptAttendance: 'Attendance by Department',
    trendTitle: '7-Day Attendance Trend',
    recentScans: 'Recent Biometric Scans',
    needsReview: 'Review Exceptions',
    allStatuses: 'All',
    exceptionsOnly: 'Exceptions',
    exportCsv: 'Export CSV',
    printReport: 'Print Signed Report',
    lockPeriod: 'Lock Period',
    unlockPeriod: 'Unlock Period',
    enrollEmployee: 'Enroll Employee',
    saveSettings: 'Save Policy',
    statusOpen: 'Open for Review',
    statusLocked: 'Locked for Payroll',
  },
  am: {
    bureauName: 'ሲዳማ ትምህርት ቢሮ',
    systemSub: 'የመገኛ እና ደመወዝ ስርዓት',
    navOperations: 'እለታዊ ስራዎች',
    navManagement: 'አስተዳደር',
    navOverview: 'አጠቃላይ እይታ',
    navAttendance: 'የሰራተኞች መገኛ',
    navTerminal: 'የጣት አሻራ መሳሪያ',
    navPayroll: 'ደመወዝ እና ቅናሽ',
    navEmployees: 'ሰራተኞች',
    navSettings: 'ቅንብሮች እና ኦዲት',
    activeRole: 'ንቁ ሚና',
    simulateScan: 'አሻራ ሞክር',
    terminalsOnline: 'መሳሪያዎች በመስመር ላይ',
    present: 'ተገኝቷል',
    late: 'ዘግይቷል',
    earlyLeave: 'ቀድሞ ወጥቷል',
    missingPunch: 'ያልተሟላ ምልክት',
    halfDay: 'ግማሽ ቀን ቀሪ',
    excused: 'በፈቃድ የቀረ',
    unnotified: 'ያልተገለጸ ቀሪ',
    holiday: 'በዓል',
    kpiPresentTitle: 'ዛሬ የተገኙ',
    kpiUnnotifiedTitle: 'ያልተገለጹ ቀሪዎች',
    kpiLateTitle: 'ዘግይተው የገቡ',
    kpiExposureTitle: 'የቀኑ ግምታዊ ቅናሽ',
    deptAttendance: 'በየክፍሉ የመገኛ ሁኔታ',
    trendTitle: 'የ7 ቀን የመገኛ ሂደት',
    recentScans: 'የቅርብ ጊዜ የአሻራ ምልክቶች',
    needsReview: 'ልዩነቶችን ገምግም',
    allStatuses: 'ሁሉም',
    exceptionsOnly: 'ልዩነቶች ብቻ',
    exportCsv: 'CSV አውርድ',
    printReport: 'የተፈረመ ሪፖርት አትም',
    lockPeriod: 'ወሩን ቆልፍ',
    unlockPeriod: 'ወሩን ክፈት',
    enrollEmployee: 'ሰራተኛ መዝግብ',
    saveSettings: 'ህጉን አስቀምጥ',
    statusOpen: 'ለግምገማ ክፍት',
    statusLocked: 'ለደመወዝ ተቆልፏል',
  },
};

// Accurate Gregorian -> Ethiopian calendar converter for dual date display
const EC_MONTHS_EN = [
  'Meskerem', 'Tikimt', 'Hidar', 'Tahsas', 'Tir', 'Yekatit',
  'Megabit', 'Miazia', 'Ginbot', 'Sene', 'Hamle', 'Nehase', 'Pagume'
];
const EC_MONTHS_AM = [
  'መስከረም', 'ጥቅምት', 'ኅዳር', 'ታኅሣሥ', 'ጥር', 'የካቲት',
  'መጋቢት', 'ሚያዝያ', 'ግንቦት', 'ሰኔ', 'ሐምሌ', 'ነሐሴ', 'ጳጉሜን'
];
const EC_DAYS_AM = ['እሑድ', 'ሰኞ', 'ማክሰኞ', 'ረቡዕ', 'ሐሙስ', 'ዓርብ', 'ቅዳሜ'];

window.getLocalTodayIso = function getLocalTodayIso() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

window.gregorianToEthiopian = function gregorianToEthiopian(dateStr) {
  const [gy, gm, gd] = dateStr.split('-').map(Number);
  // Julian Day Number (Gregorian)
  const a = Math.floor((14 - gm) / 12);
  const y = gy + 4800 - a;
  const m = gm + 12 * a - 3;
  const jdn = gd + Math.floor((153 * m + 2) / 5) + 365 * y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) - 32045;
  // Ethiopian epoch offset
  const r = (jdn - 1723856) % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);
  const ey = 4 * Math.floor((jdn - 1723856) / 1461) + Math.floor(r / 365) - Math.floor(r / 1460);
  const em = Math.floor(n / 30) + 1;
  const ed = (n % 30) + 1;
  return {
    year: ey,
    month: em,
    day: ed,
    monthEn: EC_MONTHS_EN[em - 1] || 'Meskerem',
    monthAm: EC_MONTHS_AM[em - 1] || 'መስከረም',
  };
};

window.formatDualDate = function formatDualDate(dateStr, lang) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const greg = dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const ec = window.gregorianToEthiopian(dateStr);
  if (lang === 'am') {
    const dayAm = EC_DAYS_AM[dt.getUTCDay()] || '';
    return `${dayAm}፣ ${ec.monthAm} ${ec.day}፣ ${ec.year} ዓ.ም · ${greg}`;
  }
  return `${greg} · ${ec.monthEn} ${ec.day}, ${ec.year} EC`;
};
