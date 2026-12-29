'use strict';

(() => {
  const state = {
    view: 'overview',
    lang: 'en',
    role: 'HR Officer',
    actorName: 'Ato Bekele Tadesse',
    roleDeptLock: null,
    activeDate: null,
    activePeriod: null,
    settings: null,
    departments: [],
    employees: [],
    attFilter: { date: null, dept: 'ALL', status: 'ALL', q: '' },
    payFilter: { period: null, dept: 'ALL', onlyDeductions: false, q: '' },
    empFilter: { dept: 'ALL', q: '' },
    settingsTab: 'policy',
    termState: {
      terminalId: 'TERM-01',
      empCode: 'SEB-0032',
      punchTime: '08:22',
      punchType: 'CHECK_IN',
      verifyMode: 'Fingerprint',
      lastLine: 'Ready for scan',
      lastSub: 'LAN connected · offline buffer ready',
      mood: 'idle',
    },
  };

  function t(key) {
    return (window.I18N[state.lang] && window.I18N[state.lang][key]) || (window.I18N.en[key] || key);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtETB(num) {
    return Number(num || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtInt(num) {
    return Number(num || 0).toLocaleString('en-US');
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function statusMeta(status) {
    switch (status) {
      case 'PRESENT': return { label: t('present'), cls: 'status-present' };
      case 'LATE': return { label: t('late'), cls: 'status-late' };
      case 'EARLY_LEAVE': return { label: t('earlyLeave'), cls: 'status-early' };
      case 'MISSING_PUNCH': return { label: t('missingPunch'), cls: 'status-missing' };
      case 'HALF_DAY_ABSENT': return { label: t('halfDay'), cls: 'status-absent' };
      case 'EXCUSED_LEAVE': return { label: t('excused'), cls: 'status-excused' };
      case 'UNNOTIFIED_ABSENCE': return { label: t('unnotified'), cls: 'status-absent' };
      case 'HOLIDAY': return { label: t('holiday'), cls: 'status-neutral' };
      default: return { label: status, cls: 'status-neutral' };
    }
  }

  function statusHtml(status) {
    const m = statusMeta(status);
    return `<span class="status-text ${m.cls}">${esc(m.label)}</span>`;
  }

  function toast(msg, kind = 'default') {
    const host = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 180ms ease';
      setTimeout(() => el.remove(), 200);
    }, 3000);
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function effectiveDept(selected) {
    return state.roleDeptLock || selected || 'ALL';
  }

  function updateChrome() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    const titles = {
      overview: t('navOverview'),
      attendance: t('navAttendance'),
      terminal: t('navTerminal'),
      payroll: t('navPayroll'),
      employees: t('navEmployees'),
      settings: t('navSettings'),
    };
    document.getElementById('page-title').textContent = titles[state.view] || t('navOverview');
    const liveDate = window.getLocalTodayIso ? window.getLocalTodayIso() : state.activeDate;
    document.getElementById('page-date-dual').textContent = window.formatDualDate(liveDate, state.lang);
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === state.view));
    document.querySelectorAll('.lang-btn').forEach((b) => b.classList.toggle('active', b.dataset.lang === state.lang));

    // Contextual single top-right button — less noise!
    const quickBtn = document.getElementById('quick-scan-btn');
    quickBtn.style.display = state.view === 'terminal' ? 'none' : 'inline-flex';
  }

  function updateCounters(dash) {
    const badge = document.getElementById('nav-exception-badge');
    const pending = dash.pending_review_count || 0;
    badge.textContent = pending > 0 ? String(pending) : '';
    const online = (dash.terminals || []).filter((tm) => tm.status === 'Online').length;
    document.getElementById('topbar-terminals-label').textContent = `${online} ${t('terminalsOnline')}`;
  }

  function openModal(title, bodyHtml, footerHtml) {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = bodyHtml;
    document.getElementById('modal-footer').innerHTML = footerHtml;
    document.getElementById('modal-backdrop').classList.add('open');
  }

  function closeModal() {
    document.getElementById('modal-backdrop').classList.remove('open');
  }

  function closeDrawer() {
    document.getElementById('detail-drawer').classList.remove('open');
    document.getElementById('drawer-backdrop').classList.remove('open');
    document.getElementById('detail-drawer').setAttribute('aria-hidden', 'true');
  }

  async function openEmployeeDrawer(empCode, workDate = null) {
    const targetDate = workDate || state.attFilter.date || state.activeDate;
    const drawer = document.getElementById('detail-drawer');
    const body = document.getElementById('drawer-body');
    document.getElementById('drawer-eyebrow').textContent = `${empCode} · ${targetDate}`;
    document.getElementById('drawer-title').textContent = 'Loading…';
    body.innerHTML = '<div class="loading">Loading…</div>';
    drawer.classList.add('open');
    document.getElementById('drawer-backdrop').classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');

    try {
      const data = await api(`/api/employees/${encodeURIComponent(empCode)}/history?date=${encodeURIComponent(targetDate)}`);
      const emp = data.employee;
      const rec = data.today;
      const canApprove = state.role === 'HR Officer' || state.role === 'Bureau Head' || state.role === 'Dept Head';
      const dailyRate = emp.monthly_salary / state.settings.working_days_divisor;
      const deduction = rec && rec.deductible_days > 0 ? dailyRate * rec.deductible_days : 0;

      document.getElementById('drawer-title').textContent = emp.full_name;

      const punchesHtml = (rec && rec.punches && rec.punches.length)
        ? rec.punches.map((p) => `
            <div class="clean-row static">
              <div class="clean-row-main">
                <div class="clean-row-title">${esc(p.punch_type.replace('_', ' '))}</div>
                <div class="clean-row-sub">${esc(p.terminal_id)} · ${esc(p.verify_mode)}</div>
              </div>
              <span class="mono strong">${esc(p.punch_time)}</span>
            </div>
          `).join('')
        : '<div class="cell-sub" style="padding:10px 0">No biometric scans recorded on this date.</div>';

      const overridesHtml = data.overrides.length
        ? data.overrides.slice(0, 5).map((ov) => `
            <div class="clean-row static" style="flex-direction:column;align-items:flex-start;gap:2px">
              <div style="width:100%;display:flex;justify-content:space-between">
                <span class="clean-row-title">${esc(ov.excuse_type)}</span>
                <span class="cell-sub tabular">${esc(ov.work_date)}</span>
              </div>
              <div class="clean-row-sub">${esc(ov.approved_by)} · ${esc(ov.reason)}</div>
            </div>
          `).join('')
        : '<div class="cell-sub" style="padding:8px 0">No prior adjustments.</div>';

      const reviewBlock = canApprove ? `
        <div class="review-form">
          <div class="drawer-sec-title" style="margin:0">Review &amp; justification</div>
          <div class="field">
            <label for="ov-type">Category</label>
            <select id="ov-type" class="select">
              <option value="Field Mission">Official field mission</option>
              <option value="Sick Leave">Sick leave (medical note)</option>
              <option value="Annual Leave">Annual leave</option>
              <option value="Official Training">Official training</option>
              <option value="Approved Permission">Approved permission</option>
              <option value="Biometric Override">Biometric read error override</option>
            </select>
          </div>
          <div class="field">
            <label for="ov-new-status">Decision</label>
            <select id="ov-new-status" class="select">
              <option value="EXCUSED_LEAVE">Excuse — no payroll deduction</option>
              <option value="PRESENT">Mark present — override</option>
              <option value="UNNOTIFIED_ABSENCE">Confirm unnotified absence</option>
            </select>
          </div>
          <div class="field">
            <label for="ov-reason">Audit note</label>
            <textarea id="ov-reason" class="textarea" placeholder="Brief reason or letter reference number"></textarea>
          </div>
          <button class="btn btn-primary" id="ov-submit-btn">Save decision</button>
        </div>
      ` : `<div class="cell-sub">Signed in as <strong>${esc(state.role)}</strong> (read-only).</div>`;

      body.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center">
          ${rec ? statusHtml(rec.status) : ''}
          <span class="tabular ${deduction > 0 ? 'danger-ink' : 'muted'}" style="font-size:12.5px;font-weight:500">
            ${deduction > 0 ? `Est. −ETB ${fmtETB(deduction)}` : 'No deduction'}
          </span>
        </div>

        <div class="kv-list">
          <div><div class="kv-k">Department</div><div class="kv-v">${esc(emp.department_name)}</div></div>
          <div><div class="kv-k">Title</div><div class="kv-v">${esc(emp.job_title)}</div></div>
          <div><div class="kv-k">Basic salary</div><div class="kv-v tabular">ETB ${fmtETB(emp.monthly_salary)}</div></div>
          <div><div class="kv-k">Daily rate (/${state.settings.working_days_divisor})</div><div class="kv-v tabular">ETB ${fmtETB(dailyRate)}</div></div>
          <div><div class="kv-k">Enrollment</div><div class="kv-v">${esc(emp.enrollment_method)}</div></div>
          <div><div class="kv-k">Backup card</div><div class="kv-v mono">${esc(emp.rfid_card)}</div></div>
        </div>

        <div>
          <h4 class="drawer-sec-title">Raw scans</h4>
          <div class="clean-list">${punchesHtml}</div>
        </div>

        ${reviewBlock}

        <div>
          <h4 class="drawer-sec-title">Adjustment history</h4>
          <div class="clean-list">${overridesHtml}</div>
          <div class="cell-sub" style="margin-top:8px">Original terminal scans are never altered or deleted.</div>
        </div>
      `;

      const saveBtn = document.getElementById('ov-submit-btn');
      if (saveBtn) {
        saveBtn.addEventListener('click', async () => {
          const reason = document.getElementById('ov-reason').value.trim();
          if (reason.length < 4) { toast('Add a short justification note first.', 'err'); return; }
          saveBtn.disabled = true;
          try {
            await api('/api/attendance/override', {
              method: 'POST',
              body: JSON.stringify({
                emp_code: empCode,
                work_date: targetDate,
                excuse_type: document.getElementById('ov-type').value,
                new_status: document.getElementById('ov-new-status').value,
                reason,
                actor_name: state.actorName,
                actor_role: state.role,
              }),
            });
            toast(`${emp.full_name} updated`, 'ok');
            closeDrawer();
            refreshCurrentView();
          } catch (err) {
            toast(err.message, 'err');
            saveBtn.disabled = false;
          }
        });
      }
    } catch (err) {
      body.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
    }
  }

  function getInitials(name) {
    return String(name || '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('');
  }

  // Museum-grade smooth SVG Area + Line chart with interactive hover readout
  function buildOverviewAreaChart(trend) {
    if (!trend || trend.length < 2) return '';
    const w = 960;
    const h = 196;
    const padL = 34;
    const padR = 24;
    const padT = 26;
    const padB = 30;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const maxVal = Math.max(...trend.map((d) => d.total), 10);
    const minVal = Math.floor(Math.min(...trend.map((d) => d.attended)) * 0.72 / 10) * 10;
    const span = Math.max(10, maxVal - minVal);

    const pts = trend.map((d, i) => {
      const x = padL + (i / (trend.length - 1)) * plotW;
      const y = padT + plotH - ((d.attended - minVal) / span) * plotH;
      return { x, y, ...d };
    });

    // Smooth cubic bezier path
    const makeSmooth = (arr) => {
      let p = `M ${arr[0].x.toFixed(1)} ${arr[0].y.toFixed(1)}`;
      for (let i = 0; i < arr.length - 1; i++) {
        const p0 = arr[i];
        const p1 = arr[i + 1];
        const cx = ((p0.x + p1.x) / 2).toFixed(1);
        p += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
      }
      return p;
    };

    const lineD = makeSmooth(pts);
    const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

    const ticks = [minVal, Math.round((minVal + maxVal) / 2), maxVal];
    const grid = ticks.map((val) => {
      const y = padT + plotH - ((val - minVal) / span) * plotH;
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1" stroke-dasharray="${val === minVal ? 'none' : '3 4'}"/>
        <text x="${padL - 10}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10.5" fill="var(--chart-tick)">${val}</text>
      `;
    }).join('');

    const nodes = pts.map((p, i) => {
      const isLast = i === pts.length - 1;
      const dayLabel = new Date(p.date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
      const shortDay = new Date(p.date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
      return `
        <g>
          ${isLast ? `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="10" fill="var(--accent-bar)" opacity="0.14"/>` : ''}
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isLast ? 4.5 : 3.2}" fill="var(--accent-bar)" stroke="var(--canvas)" stroke-width="2.2"/>
          ${isLast ? `<text x="${p.x.toFixed(1)}" y="${(p.y - 13).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--ink)">${p.attended}</text>` : ''}
          <text x="${p.x.toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="11" fill="${isLast ? 'var(--ink)' : 'var(--chart-label)'}" font-weight="${isLast ? 600 : 400}">${esc(shortDay)}</text>
          <rect class="ov-hit" x="${(p.x - plotW / trend.length / 2).toFixed(1)}" y="${padT}" width="${(plotW / trend.length).toFixed(1)}" height="${plotH + padB}" fill="transparent" data-idx="${i}" data-label="${esc(dayLabel)}" data-att="${p.attended}" data-late="${p.late}" data-abs="${p.unnotified}" data-total="${p.total}" data-px="${(p.x / w * 100).toFixed(2)}"/>
        </g>
      `;
    }).join('');

    return `
      <svg class="chart-svg" id="ov-trend-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="7-day attendance trend">
        <defs>
          <linearGradient id="ovAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--accent-bar)" stop-opacity="0.16"/>
            <stop offset="100%" stop-color="var(--accent-bar)" stop-opacity="0"/>
          </linearGradient>
        </defs>
        ${grid}
        <path d="${areaD}" fill="url(#ovAreaGrad)"/>
        <path d="${lineD}" fill="none" stroke="var(--accent-bar)" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
        ${nodes}
      </svg>
    `;
  }

  // ---------- 1. OVERVIEW (Editorial Executive Brief) ----------
  async function renderOverview() {
    const container = document.getElementById('view-container');
    const dept = effectiveDept('ALL');
    const [dash, excRes] = await Promise.all([
      api(`/api/dashboard?date=${encodeURIComponent(state.activeDate)}&dept=${encodeURIComponent(dept)}`),
      api(`/api/attendance?date=${encodeURIComponent(state.activeDate)}&dept=${encodeURIComponent(dept)}&status=EXCEPTIONS`),
    ]);
    state.settings = dash.settings;
    updateCounters(dash);

    const c = dash.counts;
    const attended = c.PRESENT + c.LATE + c.EARLY_LEAVE;
    const total = Math.max(1, c.total);
    const rate = ((attended / total) * 100).toFixed(1);
    const punctuality = attended ? (((attended - c.LATE) / attended) * 100).toFixed(1) : '0.0';
    const unnotifiedTotal = c.UNNOTIFIED_ABSENCE + c.HALF_DAY_ABSENT;
    const liveDate = window.getLocalTodayIso ? window.getLocalTodayIso() : state.activeDate;
    const ec = window.gregorianToEthiopian(liveDate);
    const liveDayAm = ['እሑድ', 'ሰኞ', 'ማክሰኞ', 'ረቡዕ', 'ሐሙስ', 'ዓርብ', 'ቅዳሜ'][new Date(liveDate + 'T12:00:00Z').getUTCDay()];

    // Proportional ribbon segments
    const segs = [
      { key: 'PRESENT', cls: 'ov-seg-present', label: t('present'), count: c.PRESENT },
      { key: 'LATE', cls: 'ov-seg-late', label: t('late'), count: c.LATE },
      { key: 'EARLY_LEAVE', cls: 'ov-seg-early', label: t('earlyLeave'), count: c.EARLY_LEAVE },
      { key: 'EXCUSED_LEAVE', cls: 'ov-seg-excused', label: t('excused'), count: c.EXCUSED_LEAVE },
      { key: 'MISSING_PUNCH', cls: 'ov-seg-missing', label: t('missingPunch'), count: c.MISSING_PUNCH },
      { key: 'UNNOTIFIED_ABSENCE', cls: 'ov-seg-absent', label: t('unnotified'), count: unnotifiedTotal },
    ].filter((s) => s.count > 0);

    const ribbonHtml = segs.map((s) =>
      `<button type="button" class="ov-seg ${s.cls}" style="width:${((s.count / total) * 100).toFixed(2)}%" title="${esc(s.label)}: ${s.count}" data-jump-status="${s.key}"></button>`
    ).join('');

    const legendHtml = segs.map((s) =>
      `<button type="button" class="ov-leg-btn" data-jump-status="${s.key}"><span class="ov-swatch ${s.cls}"></span><span>${esc(s.label)}</span><strong>${s.count}</strong></button>`
    ).join('');

    // Sort departments highest attendance first for instant editorial clarity
    const sortedDepts = [...dash.by_department].sort((a, b) => b.attendance_rate - a.attendance_rate);
    const deptRows = sortedDepts.map((d, idx) => {
      const okPct = d.total ? (d.present / d.total) * 100 : 0;
      const gapPct = d.total ? (d.unnotified / d.total) * 100 : 0;
      return `
        <button type="button" class="ov-dept-item" data-jump-dept="${esc(d.code)}">
          <span class="ov-rank">0${idx + 1}</span>
          <div style="min-width:0">
            <div class="ov-dept-title">${esc(state.lang === 'am' ? d.name_am : d.name_en)}</div>
            <div class="ov-dept-sub">${d.present} of ${d.total} present${d.unnotified ? ` · ${d.unnotified} unnotified` : ''}</div>
          </div>
          <div class="ov-meter">
            <div class="ov-meter-ok" style="width:${okPct.toFixed(1)}%"></div>
            ${gapPct > 0 ? `<div class="ov-meter-gap" style="width:${gapPct.toFixed(1)}%"></div>` : ''}
          </div>
          <span class="ov-dept-pct">${d.attendance_rate.toFixed(0)}%</span>
          <span class="ov-chev" aria-hidden="true">›</span>
        </button>
      `;
    }).join('');

    // Natural human-readable priority queue
    const rank = { UNNOTIFIED_ABSENCE: 0, HALF_DAY_ABSENT: 1, MISSING_PUNCH: 2, LATE: 3, EARLY_LEAVE: 4 };
    const urgent = excRes.records
      .sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9))
      .slice(0, 5);

    const describeIssue = (r) => {
      if (r.status === 'UNNOTIFIED_ABSENCE') return `No scan recorded · ${r.department_name}`;
      if (r.status === 'HALF_DAY_ABSENT') return `Half day unverified · ${r.department_name}`;
      if (r.status === 'MISSING_PUNCH') return `In ${r.check_in || '—'}, no exit scan · ${r.department_name}`;
      if (r.status === 'LATE') return `Arrived ${r.late_minutes} min late · ${r.department_name}`;
      return `Left ${r.early_minutes} min early · ${r.department_name}`;
    };

    const queueHtml = urgent.length
      ? urgent.map((r) => `
          <button type="button" class="ov-queue-row" data-open-emp="${esc(r.emp_code)}">
            <span class="ov-avatar ${r.status === 'UNNOTIFIED_ABSENCE' ? 'urgent' : ''}">${esc(getInitials(r.full_name))}</span>
            <div style="min-width:0">
              <div class="ov-q-name">${esc(r.full_name)}</div>
              <div class="ov-q-reason">${esc(describeIssue(r))}</div>
            </div>
            <span class="ov-act">Review</span>
          </button>
        `).join('')
      : '<div class="empty">No exceptions awaiting review.</div>';

    const latestScans = dash.recent_punches.slice(0, 3).map((p) =>
      `<span class="ov-live-chip"><strong>${esc(p.full_name.split(' ')[0])}</strong><span class="t">${esc(p.punch_time)}</span></span>`
    ).join('');

    const shiftNote = dash.settings.shift_mode === 'split'
      ? `Split shift ${dash.settings.morning_start}–${dash.settings.afternoon_end}`
      : `Single shift ${dash.settings.single_start}–${dash.settings.single_end}`;

    container.innerHTML = `
      <div class="ov-root">
        <!-- Focal Hero Composition -->
        <section class="ov-hero">
          <div>
            <div class="ov-eyebrow">
              <span class="ov-eyebrow-dot"></span>
              <span>${esc(state.lang === 'am' ? `${liveDayAm}፣ ${ec.monthAm} ${ec.day}፣ ${ec.year} ዓ.ም` : `${ec.monthEn} ${ec.day}, ${ec.year} EC`)} · ${esc(shiftNote)}</span>
            </div>
            <div class="ov-display-row">
              <div class="ov-big-num">${rate}<span class="pct">%</span></div>
              <div class="ov-big-caption">
                <strong>${attended} of ${c.total}</strong> staff on duty today across ${dash.by_department.length} departments${state.roleDeptLock ? ` (scoped to ${esc(state.roleDeptLock)})` : ''}.
              </div>
            </div>

            <div class="ov-ribbon-wrap">
              <div class="ov-ribbon" role="group" aria-label="Attendance distribution">${ribbonHtml}</div>
              <div class="ov-ribbon-legend">${legendHtml}</div>
            </div>
          </div>

          <div class="ov-pulse-stack">
            <button type="button" class="ov-pulse-row" id="ov-go-payroll">
              <span class="ov-pulse-k">Deduction exposure</span>
              <span class="ov-pulse-v-wrap">
                <div class="ov-pulse-v ${dash.estimated_daily_exposure > 0 ? 'danger' : ''}">ETB ${fmtETB(dash.estimated_daily_exposure)}</div>
                <div class="ov-pulse-sub">${unnotifiedTotal} unnotified · ${dash.period_status}</div>
              </span>
            </button>
            <button type="button" class="ov-pulse-row" id="ov-go-exc">
              <span class="ov-pulse-k">Awaiting HR notice</span>
              <span class="ov-pulse-v-wrap">
                <div class="ov-pulse-v">${dash.pending_review_count}</div>
                <div class="ov-pulse-sub">${c.MISSING_PUNCH} missing punch · ${unnotifiedTotal} absent</div>
              </span>
            </button>
            <button type="button" class="ov-pulse-row" id="ov-go-late">
              <span class="ov-pulse-k">On-time punctuality</span>
              <span class="ov-pulse-v-wrap">
                <div class="ov-pulse-v">${punctuality}%</div>
                <div class="ov-pulse-sub">${c.LATE} past ${dash.settings.grace_minutes} min grace</div>
              </span>
            </button>
          </div>
        </section>

        <!-- Crafted Smooth Area Trend -->
        <section class="ov-chart-section">
          <div class="ov-chart-head">
            <h2 class="ov-chart-title">7-day attendance rhythm</h2>
            <div class="ov-chart-meta">
              <span>Hover any day for breakdown</span>
              <span class="tabular">Avg ${Math.round(dash.trend.reduce((a, b) => a + b.attended, 0) / Math.max(1, dash.trend.length))} / day</span>
            </div>
          </div>
          <div class="ov-chart-stage" id="ov-chart-stage">
            <div class="ov-chart-tooltip" id="ov-chart-tooltip"></div>
            ${buildOverviewAreaChart(dash.trend)}
          </div>
        </section>

        <!-- Asymmetric Department Ranking & Human Priority Queue -->
        <section class="ov-lower-grid">
          <div>
            <div class="ov-sec-bar">
              <h2 class="ov-sec-label">Departments</h2>
              <span class="ov-sec-hint">Ranked by attendance</span>
            </div>
            <div class="ov-dept-list">${deptRows}</div>
          </div>

          <div>
            <div class="ov-sec-bar">
              <h2 class="ov-sec-label">Needs attention</h2>
              <span class="ov-sec-hint">${dash.pending_review_count} open</span>
            </div>
            <div class="ov-queue">${queueHtml}</div>
            <div class="ov-queue-foot">
              <span>No salary is cut before period lock.</span>
              <button class="text-link" id="ov-all-exc">View all →</button>
            </div>
          </div>
        </section>

        <!-- Whisper-Quiet Live Terminal Strip -->
        <div class="ov-live-strip">
          <div class="ov-live-items">
            <span>Latest scans</span>
            ${latestScans || '<span class="faint">No scans today</span>'}
          </div>
          <button class="text-link" id="ov-open-term">Open terminal →</button>
        </div>
      </div>
    `;

    // Wire interactions
    container.querySelectorAll('[data-jump-status]').forEach((el) => {
      el.addEventListener('click', () => { state.attFilter.status = el.dataset.jumpStatus; navigate('attendance'); });
    });
    container.querySelectorAll('[data-jump-dept]').forEach((el) => {
      el.addEventListener('click', () => { state.attFilter.dept = el.dataset.jumpDept; state.attFilter.status = 'ALL'; navigate('attendance'); });
    });
    container.querySelectorAll('[data-open-emp]').forEach((el) => {
      el.addEventListener('click', () => openEmployeeDrawer(el.dataset.openEmp, state.activeDate));
    });
    document.getElementById('ov-go-payroll').addEventListener('click', () => navigate('payroll'));
    document.getElementById('ov-go-exc').addEventListener('click', () => { state.attFilter.status = 'EXCEPTIONS'; navigate('attendance'); });
    document.getElementById('ov-go-late').addEventListener('click', () => { state.attFilter.status = 'LATE'; navigate('attendance'); });
    document.getElementById('ov-all-exc').addEventListener('click', () => { state.attFilter.status = 'EXCEPTIONS'; navigate('attendance'); });
    document.getElementById('ov-open-term').addEventListener('click', () => navigate('terminal'));

    // Interactive chart hover tooltip
    const tooltip = document.getElementById('ov-chart-tooltip');
    container.querySelectorAll('.ov-hit').forEach((hit) => {
      hit.addEventListener('mouseenter', () => {
        tooltip.innerHTML = `<strong>${hit.dataset.label}</strong><br/>${hit.dataset.att} of ${hit.dataset.total} attended · ${hit.dataset.late} late · ${hit.dataset.abs} unnotified`;
        tooltip.style.left = `${Math.min(84, Math.max(16, Number(hit.dataset.px)))}%`;
        tooltip.classList.add('visible');
      });
      hit.addEventListener('mouseleave', () => tooltip.classList.remove('visible'));
    });
  }

  // ---------- 2. ATTENDANCE ----------
  async function renderAttendance() {
    const container = document.getElementById('view-container');
    if (!state.attFilter.date) state.attFilter.date = state.activeDate;
    const dept = effectiveDept(state.attFilter.dept);

    const [allRes, filteredRes, empRes] = await Promise.all([
      api(`/api/attendance?date=${encodeURIComponent(state.attFilter.date)}&dept=${encodeURIComponent(dept)}`),
      api(`/api/attendance?date=${encodeURIComponent(state.attFilter.date)}&dept=${encodeURIComponent(dept)}&status=${encodeURIComponent(state.attFilter.status)}&q=${encodeURIComponent(state.attFilter.q)}`),
      state.departments.length ? Promise.resolve({ departments: state.departments }) : api('/api/employees'),
    ]);
    if (empRes.departments) state.departments = empRes.departments;

    const allRecs = allRes.records;
    const countOf = (st) => {
      if (st === 'ALL') return allRecs.length;
      if (st === 'EXCEPTIONS') return allRecs.filter((r) => ['UNNOTIFIED_ABSENCE', 'MISSING_PUNCH', 'HALF_DAY_ABSENT', 'LATE', 'EARLY_LEAVE'].includes(r.status)).length;
      return allRecs.filter((r) => r.status === st).length;
    };

    const tabs = [
      ['ALL', t('allStatuses')],
      ['EXCEPTIONS', t('exceptionsOnly')],
      ['UNNOTIFIED_ABSENCE', t('unnotified')],
      ['MISSING_PUNCH', t('missingPunch')],
      ['LATE', t('late')],
      ['EXCUSED_LEAVE', t('excused')],
      ['PRESENT', t('present')],
    ];

    const deptOpts = state.departments.map((d) =>
      `<option value="${esc(d.code)}" ${dept === d.code ? 'selected' : ''}>${esc(d.name_en)}</option>`
    ).join('');

    const rowsHtml = filteredRes.records.length
      ? filteredRes.records.map((r) => `
          <tr class="row-clickable" data-emp="${esc(r.emp_code)}">
            <td class="mono">${esc(r.emp_code)}</td>
            <td><div class="cell-title">${esc(r.full_name)}</div><div class="cell-sub">${esc(r.department_name)}</div></td>
            <td class="mono">${r.check_in || '—'}</td>
            <td class="mono">${r.check_out || '—'}</td>
            <td class="num">${r.worked_hours > 0 ? r.worked_hours.toFixed(1) + 'h' : '—'}</td>
            <td class="num ${r.late_minutes > 0 ? 'warn-ink' : 'faint'}">${r.late_minutes > 0 ? r.late_minutes + 'm' : '—'}</td>
            <td>${statusHtml(r.status)}${r.override ? ` <span class="cell-sub">· ${esc(r.override.excuse_type)}</span>` : ''}</td>
          </tr>
        `).join('')
      : '<tr><td colspan="7" class="empty">No matching attendance records.</td></tr>';

    container.innerHTML = `
      <div class="tabs">
        ${tabs.map(([v, label]) => `
          <button class="tab-btn ${state.attFilter.status === v ? 'active' : ''}" data-status="${v}">
            ${esc(label)} <span class="tab-count">${countOf(v)}</span>
          </button>
        `).join('')}
      </div>

      <div class="toolbar">
        <div class="toolbar-group">
          <input type="search" class="input" id="att-search" placeholder="Search name or ID" value="${esc(state.attFilter.q)}" style="width:220px" />
          <select class="select" id="att-dept" ${state.roleDeptLock ? 'disabled' : ''}>
            <option value="ALL">All departments</option>
            ${deptOpts}
          </select>
        </div>
        <input type="date" class="input tabular" id="att-date" value="${esc(state.attFilter.date)}" />
      </div>

      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Employee</th>
              <th>In</th>
              <th>Out</th>
              <th class="num">Hours</th>
              <th class="num">Late</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    container.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => { state.attFilter.status = b.dataset.status; renderAttendance(); }));
    document.getElementById('att-date').addEventListener('change', (e) => { state.attFilter.date = e.target.value; renderAttendance(); });
    document.getElementById('att-dept').addEventListener('change', (e) => { state.attFilter.dept = e.target.value; renderAttendance(); });
    let tmr;
    document.getElementById('att-search').addEventListener('input', (e) => {
      state.attFilter.q = e.target.value;
      clearTimeout(tmr);
      tmr = setTimeout(renderAttendance, 200);
    });
    container.querySelectorAll('tr[data-emp]').forEach((tr) => tr.addEventListener('click', () => openEmployeeDrawer(tr.dataset.emp, state.attFilter.date)));
  }

  // ---------- 3. TERMINAL (Clean Industrial Design) ----------
  async function renderTerminal() {
    const container = document.getElementById('view-container');
    const [dash, empRes] = await Promise.all([
      api(`/api/dashboard?date=${encodeURIComponent(state.activeDate)}`),
      state.employees.length ? Promise.resolve({ employees: state.employees }) : api('/api/employees'),
    ]);
    state.employees = empRes.employees;
    updateCounters(dash);

    const empOptions = state.employees.map((e) =>
      `<option value="${esc(e.emp_code)}" ${e.emp_code === state.termState.empCode ? 'selected' : ''}>${esc(e.emp_code)} · ${esc(e.full_name)}</option>`
    ).join('');

    const termRows = dash.terminals.map((tm) => `
      <tr>
        <td><div class="cell-title">${esc(tm.id)} · ${esc(tm.name)}</div><div class="cell-sub">${esc(tm.model)}</div></td>
        <td class="mono">${esc(tm.ip_address)}:${tm.port}</td>
        <td>${esc(tm.protocol)}</td>
        <td class="num">${fmtInt(tm.log_count)} / ${fmtInt(tm.log_capacity)}</td>
        <td class="num"><button class="text-link" data-ping="${esc(tm.id)}">Ping</button></td>
      </tr>
    `).join('');

    const recentRows = dash.recent_punches.slice(0, 6).map((p) => `
      <div class="clean-row static">
        <div class="clean-row-main">
          <div class="clean-row-title">${esc(p.full_name)} <span class="mono muted" style="font-size:11px">${esc(p.emp_code)}</span></div>
          <div class="clean-row-sub">${esc(p.punch_type.replace('_', ' '))} · ${esc(p.terminal_id)} · ${esc(p.verify_mode)}</div>
        </div>
        <span class="mono strong">${esc(p.punch_time)}</span>
      </div>
    `).join('');

    const moodCls = state.termState.mood === 'ok' ? 'state-ok' : (state.termState.mood === 'warn' ? 'state-warn' : '');

    container.innerHTML = `
      <div class="terminal-layout">
        <div>
          <div class="hardware-perspective" id="hardware-perspective">
            <div class="hardware-stage ${moodCls}" id="hardware-stage">
              <img src="/assets/terminal-hardware.png" alt="Wall-mounted biometric fingerprint and face recognition terminal" class="hardware-photo" />
              <div class="hardware-led" aria-hidden="true"></div>
              <div class="hardware-screen">
                <div class="hardware-screen-top">
                  <span>${esc(state.termState.terminalId)}</span>
                  <span>${esc(state.termState.punchType.replace('_', ' '))}</span>
                </div>
                <div>
                  <div class="hardware-screen-clock" id="zk-clock">${esc(state.termState.punchTime)}</div>
                  <div class="hardware-screen-readout">
                    <strong>${esc(state.termState.lastLine)}</strong><br/>
                    <span>${esc(state.termState.lastSub)}</span>
                  </div>
                </div>
                <div class="hardware-screen-foot">
                  <span>${esc(state.activeDate)}</span>
                  <span>${esc(state.termState.verifyMode)}</span>
                </div>
              </div>
              <button type="button" class="hardware-sensor-hotspot" id="zk-scan-pad" title="Click optical sensor to simulate fingerprint scan" aria-label="Simulate fingerprint scan">
                <span class="scan-beam" aria-hidden="true"></span>
              </button>
            </div>
          </div>
          <div class="hardware-caption">Move cursor to inspect 3D angle · Click optical sensor to scan</div>
        </div>

        <div class="form-stack">
          <div>
            <h2 class="section-title" style="margin-bottom:4px">Simulate biometric scan</h2>
            <div class="section-sub">Posts a live punch into SQLite and immediately recalculates attendance and payroll.</div>
          </div>

          <div class="field">
            <label for="sim-emp">Employee</label>
            <select id="sim-emp" class="select">${empOptions}</select>
          </div>
          <div class="form-row-2">
            <div class="field">
              <label for="sim-terminal">Terminal</label>
              <select id="sim-terminal" class="select">
                <option value="TERM-01" ${state.termState.terminalId === 'TERM-01' ? 'selected' : ''}>TERM-01 · Main East</option>
                <option value="TERM-02" ${state.termState.terminalId === 'TERM-02' ? 'selected' : ''}>TERM-02 · Annex West</option>
              </select>
            </div>
            <div class="field">
              <label for="sim-verify">Method</label>
              <select id="sim-verify" class="select">
                <option value="Fingerprint" ${state.termState.verifyMode === 'Fingerprint' ? 'selected' : ''}>Fingerprint</option>
                <option value="Face" ${state.termState.verifyMode === 'Face' ? 'selected' : ''}>Face</option>
                <option value="RFID Card" ${state.termState.verifyMode === 'RFID Card' ? 'selected' : ''}>RFID card</option>
              </select>
            </div>
          </div>
          <div class="form-row-2">
            <div class="field">
              <label for="sim-type">Event</label>
              <select id="sim-type" class="select">
                <option value="CHECK_IN" ${state.termState.punchType === 'CHECK_IN' ? 'selected' : ''}>Check in</option>
                <option value="BREAK_OUT" ${state.termState.punchType === 'BREAK_OUT' ? 'selected' : ''}>Lunch out</option>
                <option value="BREAK_IN" ${state.termState.punchType === 'BREAK_IN' ? 'selected' : ''}>Afternoon in</option>
                <option value="CHECK_OUT" ${state.termState.punchType === 'CHECK_OUT' ? 'selected' : ''}>Check out</option>
              </select>
            </div>
            <div class="field">
              <label for="sim-time">Time</label>
              <input type="time" id="sim-time" class="input tabular" value="${esc(state.termState.punchTime)}" />
            </div>
          </div>

          <div class="preset-strip">
            <button class="text-link" data-preset="ontime">On-time 08:22</button>
            <button class="text-link" data-preset="late">Late 09:08</button>
            <button class="text-link" data-preset="early">Early exit 15:50</button>
            <button class="text-link" data-preset="checkout">Exit 17:32</button>
          </div>

          <div>
            <button class="btn btn-primary" id="sim-submit-btn">Record punch</button>
          </div>
        </div>
      </div>

      <section class="section" style="margin-top:44px">
        <div class="section-head">
          <h2 class="section-title">Connected devices</h2>
          <span class="section-sub mono">POST /iclock/cdata · TCP 4370</span>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Device</th><th>Address</th><th>Protocol</th><th class="num">Buffer</th><th class="num">Check</th></tr></thead>
            <tbody>${termRows}</tbody>
          </table>
        </div>
      </section>

      <section class="section" style="margin-bottom:0">
        <div class="section-head"><h2 class="section-title">Recent scans today</h2></div>
        <div class="clean-list">${recentRows || '<div class="empty">No scans yet.</div>'}</div>
      </section>
    `;

    const bind = (id, key) => document.getElementById(id).addEventListener('change', (e) => {
      state.termState[key] = e.target.value;
      if (key === 'punchTime') document.getElementById('zk-clock').textContent = e.target.value;
    });
    bind('sim-emp', 'empCode');
    bind('sim-terminal', 'terminalId');
    bind('sim-verify', 'verifyMode');
    bind('sim-type', 'punchType');
    bind('sim-time', 'punchTime');

    container.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = btn.dataset.preset;
        if (p === 'ontime') { state.termState.punchType = 'CHECK_IN'; state.termState.punchTime = '08:22'; }
        if (p === 'late') { state.termState.punchType = 'CHECK_IN'; state.termState.punchTime = '09:08'; }
        if (p === 'early') { state.termState.punchType = 'CHECK_OUT'; state.termState.punchTime = '15:50'; }
        if (p === 'checkout') { state.termState.punchType = 'CHECK_OUT'; state.termState.punchTime = '17:32'; }
        document.getElementById('sim-type').value = state.termState.punchType;
        document.getElementById('sim-time').value = state.termState.punchTime;
        document.getElementById('zk-clock').textContent = state.termState.punchTime;
      });
    });

    const scan = async () => {
      const pad = document.getElementById('zk-scan-pad');
      pad.classList.remove('scanning');
      void pad.offsetWidth;
      pad.classList.add('scanning');
      try {
        const res = await api('/api/punches/ingest', {
          method: 'POST',
          body: JSON.stringify({
            emp_code: state.termState.empCode,
            punch_date: state.activeDate,
            punch_time: state.termState.punchTime,
            punch_type: state.termState.punchType,
            terminal_id: state.termState.terminalId,
            verify_mode: state.termState.verifyMode,
            source: 'SIMULATOR',
          }),
        });
        const ev = res.evaluated;
        state.termState.mood = (ev.status === 'LATE' || ev.status === 'EARLY_LEAVE') ? 'warn' : 'ok';
        state.termState.lastLine = res.employee.full_name;
        state.termState.lastSub = `${res.punch.punch_time} · ${statusMeta(ev.status).label}`;
        toast(`Recorded ${ev.emp_code} → ${statusMeta(ev.status).label}`, 'ok');
        setTimeout(renderTerminal, 380);
      } catch (err) {
        pad.classList.remove('scanning');
        toast(err.message, 'err');
      }
    };
    document.getElementById('zk-scan-pad').addEventListener('click', scan);
    document.getElementById('sim-submit-btn').addEventListener('click', scan);

    // Subtle realistic 3D hover tilt
    const persp = document.getElementById('hardware-perspective');
    const stage = document.getElementById('hardware-stage');
    if (persp && stage) {
      persp.addEventListener('mousemove', (e) => {
        const rect = persp.getBoundingClientRect();
        const nx = (e.clientX - rect.left) / rect.width - 0.5;
        const ny = (e.clientY - rect.top) / rect.height - 0.5;
        stage.style.setProperty('--tilt-y', `${(nx * 14).toFixed(2)}deg`);
        stage.style.setProperty('--tilt-x', `${(-ny * 10).toFixed(2)}deg`);
      });
      persp.addEventListener('mouseleave', () => {
        stage.style.setProperty('--tilt-y', '-4deg');
        stage.style.setProperty('--tilt-x', '2deg');
      });
    }
    container.querySelectorAll('[data-ping]').forEach((b) => {
      b.addEventListener('click', async () => {
        await api('/api/terminals/sync', { method: 'POST', body: JSON.stringify({ id: b.dataset.ping, actor_name: state.actorName, actor_role: state.role }) });
        toast(`${b.dataset.ping} responded in 14ms`, 'ok');
      });
    });
  }

  // ---------- 4. PAYROLL (Swiss Financial Ledger) ----------
  async function renderPayroll() {
    const container = document.getElementById('view-container');
    if (!state.payFilter.period) state.payFilter.period = state.activePeriod;
    const dept = effectiveDept(state.payFilter.dept);

    const [pay, empRes] = await Promise.all([
      api(`/api/payroll/summary?period=${encodeURIComponent(state.payFilter.period)}&dept=${encodeURIComponent(dept)}`),
      state.departments.length ? Promise.resolve({ departments: state.departments }) : api('/api/employees'),
    ]);
    if (empRes.departments) state.departments = empRes.departments;

    const locked = pay.period_info.status === 'Locked';
    const q = state.payFilter.q.trim().toLowerCase();
    let rows = pay.rows;
    if (state.payFilter.onlyDeductions) rows = rows.filter((r) => r.total_deduction > 0);
    if (q) rows = rows.filter((r) => r.emp_code.toLowerCase().includes(q) || r.full_name.toLowerCase().includes(q) || r.department_name.toLowerCase().includes(q));

    document.getElementById('print-meta').innerHTML = `
      <div><strong>Period:</strong> ${esc(pay.period)}</div>
      <div><strong>Days:</strong> ${pay.working_days_evaluated} (/${pay.working_days_divisor})</div>
      <div><strong>Status:</strong> ${esc(pay.period_info.status)}</div>
    `;

    const deptOpts = state.departments.map((d) =>
      `<option value="${esc(d.code)}" ${dept === d.code ? 'selected' : ''}>${esc(d.name_en)}</option>`
    ).join('');

    const rowsHtml = rows.length
      ? rows.map((r) => `
          <tr>
            <td class="mono">${esc(r.emp_code)}</td>
            <td><div class="cell-title">${esc(r.full_name)}</div><div class="cell-sub">${esc(r.department_name)}</div></td>
            <td class="num">${fmtETB(r.monthly_salary)}</td>
            <td class="num muted">${r.present_days}</td>
            <td class="num muted">${r.excused_days}</td>
            <td class="num ${r.unnotified_days > 0 ? 'danger-ink strong' : 'faint'}">${r.unnotified_days}</td>
            <td class="num ${r.total_deduction > 0 ? 'danger-ink strong' : 'faint'}">${r.total_deduction > 0 ? '−' + fmtETB(r.total_deduction) : '0.00'}</td>
            <td class="num strong">${fmtETB(r.net_pay)}</td>
          </tr>
        `).join('')
      : '<tr><td colspan="8" class="empty">No matching payroll rows.</td></tr>';

    container.innerHTML = `
      <div class="toolbar no-print" style="margin-bottom:20px">
        <div class="toolbar-group">
          ${statusHtml(locked ? 'PRESENT' : 'LATE').replace(locked ? t('present') : t('late'), locked ? t('statusLocked') : t('statusOpen'))}
          <span class="cell-sub tabular">· ${esc(pay.period)} · ${pay.working_days_evaluated} days evaluated · divisor /${pay.working_days_divisor}</span>
        </div>
        <div class="toolbar-group">
          <button class="btn btn-sm" id="pay-export-btn">Export CSV</button>
          <button class="btn btn-sm" id="pay-print-btn">Print</button>
          <button class="btn btn-sm ${locked ? '' : 'btn-primary'}" id="pay-lock-btn">${locked ? t('unlockPeriod') : t('lockPeriod')}</button>
        </div>
      </div>

      <section class="ledger-strip">
        <div class="ledger-item">
          <span class="ledger-label">Gross payroll</span>
          <span class="ledger-value sm">ETB ${fmtETB(pay.totals.base_salary)}</span>
          <span class="ledger-note">${pay.totals.employees} employees</span>
        </div>
        <div class="ledger-item">
          <span class="ledger-label">Deductions</span>
          <span class="ledger-value sm danger-ink">−ETB ${fmtETB(pay.totals.total_deduction)}</span>
          <span class="ledger-note">${pay.totals.affected_employees} staff affected</span>
        </div>
        <div class="ledger-item">
          <span class="ledger-label">Unnotified days</span>
          <span class="ledger-value">${pay.totals.unnotified_days}</span>
          <span class="ledger-note">${pay.totals.excused_days} excused protected</span>
        </div>
        <div class="ledger-item">
          <span class="ledger-label">Net payable</span>
          <span class="ledger-value sm">ETB ${fmtETB(pay.totals.net_payroll)}</span>
          <span class="ledger-note">Late: ${pay.settings.deduct_late ? 'deducted' : 'warning only'}</span>
        </div>
      </section>

      <div class="tabs no-print">
        <button class="tab-btn ${!state.payFilter.onlyDeductions ? 'active' : ''}" id="pay-all">All <span class="tab-count">${pay.rows.length}</span></button>
        <button class="tab-btn ${state.payFilter.onlyDeductions ? 'active' : ''}" id="pay-ded">With deductions <span class="tab-count">${pay.totals.affected_employees}</span></button>
      </div>

      <div class="toolbar no-print">
        <div class="toolbar-group">
          <input type="search" class="input" id="pay-search" placeholder="Search employee" value="${esc(state.payFilter.q)}" style="width:220px" />
          <select class="select" id="pay-dept" ${state.roleDeptLock ? 'disabled' : ''}>
            <option value="ALL">All departments</option>
            ${deptOpts}
          </select>
        </div>
        <button class="text-link" id="pay-rules-link">Edit formula</button>
      </div>

      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Employee</th>
              <th class="num">Salary (ETB)</th>
              <th class="num">Present</th>
              <th class="num">Excused</th>
              <th class="num">Unnotified</th>
              <th class="num">Deduction</th>
              <th class="num">Net pay</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>

      <div class="print-signatures">
        <div class="sig-box"><div class="sig-role">Prepared By — HR Officer</div><div>Name / Signature / Date</div></div>
        <div class="sig-box"><div class="sig-role">Verified By — Finance Officer</div><div>Name / Signature / Date</div></div>
        <div class="sig-box"><div class="sig-role">Approved By — Bureau Head</div><div>Name / Signature / Stamp</div></div>
      </div>
    `;

    document.getElementById('pay-export-btn').addEventListener('click', () => {
      window.location.href = `/api/payroll/export?period=${encodeURIComponent(pay.period)}&dept=${encodeURIComponent(dept)}`;
      toast('Downloading CSV…', 'ok');
    });
    document.getElementById('pay-print-btn').addEventListener('click', () => window.print());
    document.getElementById('pay-rules-link').addEventListener('click', () => { state.settingsTab = 'policy'; navigate('settings'); });
    document.getElementById('pay-all').addEventListener('click', () => { state.payFilter.onlyDeductions = false; renderPayroll(); });
    document.getElementById('pay-ded').addEventListener('click', () => { state.payFilter.onlyDeductions = true; renderPayroll(); });
    document.getElementById('pay-dept').addEventListener('change', (e) => { state.payFilter.dept = e.target.value; renderPayroll(); });
    let tmr;
    document.getElementById('pay-search').addEventListener('input', (e) => {
      state.payFilter.q = e.target.value;
      clearTimeout(tmr);
      tmr = setTimeout(renderPayroll, 200);
    });
    document.getElementById('pay-lock-btn').addEventListener('click', () => {
      const action = locked ? 'unlock' : 'lock';
      openModal(
        locked ? `Unlock ${pay.period}` : `Lock ${pay.period}`,
        locked
          ? `<p style="margin:0" class="muted">Reopening allows HR officers to add leave approvals before payout.</p>`
          : `<p style="margin:0" class="muted">Freezes <strong>${pay.totals.employees}</strong> employee records with <strong>ETB ${fmtETB(pay.totals.total_deduction)}</strong> in total deductions.</p>`,
        `<button class="btn" id="m-cancel">Cancel</button><button class="btn ${locked ? '' : 'btn-primary'}" id="m-confirm">${locked ? 'Unlock' : 'Lock period'}</button>`
      );
      document.getElementById('m-cancel').addEventListener('click', closeModal);
      document.getElementById('m-confirm').addEventListener('click', async () => {
        await api('/api/payroll/lock', { method: 'POST', body: JSON.stringify({ period: pay.period, action, actor_name: state.actorName, actor_role: state.role }) });
        closeModal();
        toast(locked ? `Unlocked ${pay.period}` : `Locked ${pay.period}`, 'ok');
        renderPayroll();
      });
    });
  }

  // ---------- 5. EMPLOYEES ----------
  async function renderEmployees() {
    const container = document.getElementById('view-container');
    const dept = effectiveDept(state.empFilter.dept);
    const data = await api(`/api/employees?dept=${encodeURIComponent(dept)}&q=${encodeURIComponent(state.empFilter.q)}`);
    state.departments = data.departments;
    if (dept === 'ALL' && !state.empFilter.q) state.employees = data.employees;

    const deptOpts = data.departments.map((d) =>
      `<option value="${esc(d.code)}" ${dept === d.code ? 'selected' : ''}>${esc(d.name_en)}</option>`
    ).join('');

    const rowsHtml = data.employees.map((e) => `
      <tr class="row-clickable" data-emp="${esc(e.emp_code)}">
        <td class="mono">${esc(e.emp_code)}</td>
        <td><div class="cell-title">${esc(e.full_name)}</div><div class="cell-sub">${esc(e.job_title)}</div></td>
        <td>${esc(e.department_name)}</td>
        <td class="muted">${esc(e.enrollment_method)}</td>
        <td class="mono muted">${esc(e.rfid_card)}</td>
        <td class="num">${fmtETB(e.monthly_salary)}</td>
      </tr>
    `).join('');

    container.innerHTML = `
      <div class="toolbar">
        <div class="toolbar-group">
          <input type="search" class="input" id="emp-search" placeholder="Search ${data.count} staff" value="${esc(state.empFilter.q)}" style="width:220px" />
          <select class="select" id="emp-dept" ${state.roleDeptLock ? 'disabled' : ''}>
            <option value="ALL">All departments</option>
            ${deptOpts}
          </select>
        </div>
        <button class="btn btn-sm btn-primary" id="emp-add-btn">Enroll employee</button>
      </div>

      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Employee</th>
              <th>Department</th>
              <th>Enrollment</th>
              <th>Card</th>
              <th class="num">Salary (ETB)</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    document.getElementById('emp-dept').addEventListener('change', (e) => { state.empFilter.dept = e.target.value; renderEmployees(); });
    let tmr;
    document.getElementById('emp-search').addEventListener('input', (e) => {
      state.empFilter.q = e.target.value;
      clearTimeout(tmr);
      tmr = setTimeout(renderEmployees, 200);
    });
    container.querySelectorAll('tr[data-emp]').forEach((tr) => tr.addEventListener('click', () => openEmployeeDrawer(tr.dataset.emp)));
    document.getElementById('emp-add-btn').addEventListener('click', () => {
      openModal(
        'Enroll employee',
        `
          <div class="field"><label for="ne-name">Full name</label><input id="ne-name" class="input" placeholder="Biruk Tadesse" /></div>
          <div class="form-row-2">
            <div class="field"><label for="ne-dept">Department</label><select id="ne-dept" class="select">${data.departments.map((d) => `<option value="${esc(d.code)}">${esc(d.name_en)}</option>`).join('')}</select></div>
            <div class="field"><label for="ne-gender">Gender</label><select id="ne-gender" class="select"><option value="M">Male</option><option value="F">Female</option></select></div>
          </div>
          <div class="form-row-2">
            <div class="field"><label for="ne-title">Title</label><input id="ne-title" class="input" placeholder="Education Officer" /></div>
            <div class="field"><label for="ne-salary">Monthly salary (ETB)</label><input id="ne-salary" type="number" class="input tabular" value="10200" /></div>
          </div>
          <div class="form-row-2">
            <div class="field"><label for="ne-phone">Phone</label><input id="ne-phone" class="input" placeholder="0911-234-5678" /></div>
            <div class="field"><label for="ne-method">Enrollment</label><select id="ne-method" class="select"><option>Fingerprint + Face</option><option>Dual Fingerprint</option><option>RFID Card (Backup)</option></select></div>
          </div>
        `,
        `<button class="btn" id="m-cancel">Cancel</button><button class="btn btn-primary" id="m-save">Save</button>`
      );
      document.getElementById('m-cancel').addEventListener('click', closeModal);
      document.getElementById('m-save').addEventListener('click', async () => {
        try {
          const created = await api('/api/employees', {
            method: 'POST',
            body: JSON.stringify({
              full_name: document.getElementById('ne-name').value,
              department_code: document.getElementById('ne-dept').value,
              gender: document.getElementById('ne-gender').value,
              job_title: document.getElementById('ne-title').value,
              monthly_salary: document.getElementById('ne-salary').value,
              phone: document.getElementById('ne-phone').value,
              enrollment_method: document.getElementById('ne-method').value,
              actor_name: state.actorName,
              actor_role: state.role,
            }),
          });
          closeModal();
          toast(`Enrolled ${created.emp_code}`, 'ok');
          state.employees = [];
          renderEmployees();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    });
  }

  // ---------- 6. SETTINGS (Narrow Readable Column) ----------
  async function renderSettings() {
    const container = document.getElementById('view-container');
    const [setRes, auditRes] = await Promise.all([api('/api/settings'), api('/api/audit?limit=60')]);
    const s = setRes.settings;
    state.settings = s;

    let bodyHtml = '';
    if (state.settingsTab === 'policy') {
      bodyHtml = `
        <div class="settings-col">
          <div class="form-row-2">
            <div class="field">
              <label for="st-shift">Schedule</label>
              <select id="st-shift" class="select">
                <option value="split" ${s.shift_mode === 'split' ? 'selected' : ''}>Split shift (AM + PM)</option>
                <option value="single" ${s.shift_mode === 'single' ? 'selected' : ''}>Single shift</option>
              </select>
            </div>
            <div class="field">
              <label for="st-grace">Grace period (min)</label>
              <input id="st-grace" type="number" min="0" max="60" class="input tabular" value="${s.grace_minutes}" />
            </div>
          </div>

          <div class="form-row-2">
            <div class="field">
              <label for="st-mstart">Start time</label>
              <input id="st-mstart" type="time" class="input tabular" value="${s.shift_mode === 'split' ? s.morning_start : s.single_start}" />
            </div>
            <div class="field">
              <label for="st-aend">End time</label>
              <input id="st-aend" type="time" class="input tabular" value="${s.shift_mode === 'split' ? s.afternoon_end : s.single_end}" />
            </div>
          </div>

          <div class="form-row-2">
            <div class="field">
              <label for="st-divisor">Daily rate divisor</label>
              <select id="st-divisor" class="select">
                <option value="22" ${s.working_days_divisor === 22 ? 'selected' : ''}>22 working days</option>
                <option value="26" ${s.working_days_divisor === 26 ? 'selected' : ''}>26 working days</option>
                <option value="30" ${s.working_days_divisor === 30 ? 'selected' : ''}>30 calendar days</option>
              </select>
            </div>
            <div class="field">
              <label for="st-hours">Hours per day</label>
              <input id="st-hours" type="number" min="4" max="12" class="input tabular" value="${s.hours_per_day}" />
            </div>
          </div>

          <div>
            <div class="toggle-line">
              <div>
                <div class="cell-title">Deduct late minutes</div>
                <div class="cell-sub">Off by default — late arrivals are tracked without cutting pay.</div>
              </div>
              <input type="checkbox" id="st-ded-late" ${s.deduct_late ? 'checked' : ''} />
            </div>
            <div class="toggle-line" style="border-bottom:1px solid var(--line)">
              <div>
                <div class="cell-title">Deduct early departures</div>
                <div class="cell-sub">Proportional hourly deduction for unexcused early exits.</div>
              </div>
              <input type="checkbox" id="st-ded-early" ${s.deduct_early ? 'checked' : ''} />
            </div>
          </div>

          <div><button class="btn btn-primary" id="st-save-btn">Save policy</button></div>
        </div>
      `;
    } else if (state.settingsTab === 'holidays') {
      bodyHtml = `
        <div class="toolbar">
          <span class="cell-sub">Exempt public holidays — staff are never marked absent.</span>
          <button class="btn btn-sm" id="hol-add-btn">Add holiday</button>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Date</th><th>Holiday</th><th>Amharic</th></tr></thead>
            <tbody>
              ${setRes.holidays.map((h) => `
                <tr>
                  <td class="mono">${esc(h.date)}</td>
                  <td class="cell-title">${esc(h.name_en)}</td>
                  <td class="muted">${esc(h.name_am)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Details</th></tr></thead>
            <tbody>
              ${auditRes.logs.map((l) => `
                <tr>
                  <td class="mono" style="white-space:nowrap">${esc(l.created_at.slice(0, 16).replace('T', ' '))}</td>
                  <td><div class="cell-title">${esc(l.actor_name)}</div><div class="cell-sub">${esc(l.actor_role)}</div></td>
                  <td class="mono">${esc(l.action)}</td>
                  <td class="mono muted">${esc(l.target)}</td>
                  <td class="muted">${esc(l.details)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    container.innerHTML = `
      <div class="tabs">
        <button class="tab-btn ${state.settingsTab === 'policy' ? 'active' : ''}" data-tab="policy">Policy</button>
        <button class="tab-btn ${state.settingsTab === 'holidays' ? 'active' : ''}" data-tab="holidays">Holidays</button>
        <button class="tab-btn ${state.settingsTab === 'audit' ? 'active' : ''}" data-tab="audit">Audit log</button>
      </div>
      ${bodyHtml}
    `;

    container.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => { state.settingsTab = b.dataset.tab; renderSettings(); }));

    const saveBtn = document.getElementById('st-save-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', async () => {
        const mode = document.getElementById('st-shift').value;
        const patch = {
          shift_mode: mode,
          grace_minutes: Number(document.getElementById('st-grace').value),
          working_days_divisor: Number(document.getElementById('st-divisor').value),
          hours_per_day: Number(document.getElementById('st-hours').value),
          deduct_late: document.getElementById('st-ded-late').checked,
          deduct_early: document.getElementById('st-ded-early').checked,
          actor_name: state.actorName,
          actor_role: state.role,
        };
        if (mode === 'split') {
          patch.morning_start = document.getElementById('st-mstart').value;
          patch.afternoon_end = document.getElementById('st-aend').value;
        } else {
          patch.single_start = document.getElementById('st-mstart').value;
          patch.single_end = document.getElementById('st-aend').value;
        }
        await api('/api/settings', { method: 'PUT', body: JSON.stringify(patch) });
        toast('Policy saved', 'ok');
        renderSettings();
      });
    }

    const holBtn = document.getElementById('hol-add-btn');
    if (holBtn) {
      holBtn.addEventListener('click', () => {
        openModal(
          'Add holiday',
          `
            <div class="field"><label for="h-date">Date</label><input type="date" id="h-date" class="input tabular" value="${esc(state.activeDate)}" /></div>
            <div class="field"><label for="h-en">English name</label><input id="h-en" class="input" placeholder="Regional Education Day" /></div>
            <div class="field"><label for="h-am">Amharic name</label><input id="h-am" class="input" placeholder="የክልል ትምህርት ቀን" /></div>
          `,
          `<button class="btn" id="m-cancel">Cancel</button><button class="btn btn-primary" id="m-save">Add</button>`
        );
        document.getElementById('m-cancel').addEventListener('click', closeModal);
        document.getElementById('m-save').addEventListener('click', async () => {
          try {
            await api('/api/holidays', {
              method: 'POST',
              body: JSON.stringify({
                date: document.getElementById('h-date').value,
                name_en: document.getElementById('h-en').value,
                name_am: document.getElementById('h-am').value,
                actor_name: state.actorName,
                actor_role: state.role,
              }),
            });
            closeModal();
            toast('Holiday added', 'ok');
            renderSettings();
          } catch (err) {
            toast(err.message, 'err');
          }
        });
      });
    }
  }

  async function refreshCurrentView() {
    updateChrome();
    try {
      if (state.view === 'overview') await renderOverview();
      else if (state.view === 'attendance') await renderAttendance();
      else if (state.view === 'terminal') await renderTerminal();
      else if (state.view === 'payroll') await renderPayroll();
      else if (state.view === 'employees') await renderEmployees();
      else if (state.view === 'settings') await renderSettings();
    } catch (err) {
      document.getElementById('view-container').innerHTML = `<div class="empty">${esc(err.message)}</div>`;
    }
  }

  function navigate(view) {
    state.view = view;
    document.getElementById('sidebar').classList.remove('open');
    refreshCurrentView();
  }

  function applyTheme(theme) {
    const t = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('seb_theme', t); } catch (_) {}
    const btn = document.getElementById('theme-toggle-btn');
    if (btn) {
      btn.innerHTML = t === 'dark' ? window.ICONS.sun : window.ICONS.moon;
      btn.title = t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
      btn.setAttribute('aria-label', btn.title);
    }
  }

  async function init() {
    window.renderStaticIcons();
    let savedTheme = 'light';
    try { savedTheme = localStorage.getItem('seb_theme') || 'light'; } catch (_) {}
    applyTheme(savedTheme);

    const setData = await api('/api/settings');
    state.settings = setData.settings;
    state.activeDate = setData.settings.active_date;
    state.activePeriod = setData.settings.active_period;
    state.attFilter.date = state.activeDate;
    state.payFilter.period = state.activePeriod;

    document.getElementById('theme-toggle-btn').addEventListener('click', () => {
      const curr = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      applyTheme(curr === 'dark' ? 'light' : 'dark');
    });

    document.querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', () => navigate(b.dataset.view)));
    document.getElementById('quick-scan-btn').addEventListener('click', () => navigate('terminal'));
    document.getElementById('drawer-close-btn').addEventListener('click', closeDrawer);
    document.getElementById('drawer-backdrop').addEventListener('click', closeDrawer);
    document.getElementById('modal-close-btn').addEventListener('click', closeModal);
    document.getElementById('modal-backdrop').addEventListener('click', (e) => { if (e.target.id === 'modal-backdrop') closeModal(); });
    document.getElementById('mobile-menu-btn').addEventListener('click', () => document.getElementById('sidebar').classList.toggle('open'));

    document.querySelectorAll('.lang-btn').forEach((b) => b.addEventListener('click', () => { state.lang = b.dataset.lang; refreshCurrentView(); }));
    document.getElementById('role-select').addEventListener('change', (e) => {
      const [role, name] = e.target.value.split('|');
      state.role = role;
      state.actorName = name;
      state.roleDeptLock = role === 'Dept Head' ? 'FIN' : null;
      toast(`Viewing as ${role}`);
      refreshCurrentView();
    });

    // Keep top-bar date live across midnight and tab focus
    let lastShownDate = window.getLocalTodayIso();
    const checkDateRollover = () => {
      const nowDate = window.getLocalTodayIso();
      if (nowDate !== lastShownDate) {
        lastShownDate = nowDate;
        updateChrome();
      }
    };
    setInterval(checkDateRollover, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDateRollover(); });

    await refreshCurrentView();
  }

  init().catch((err) => {
    document.getElementById('view-container').innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  });
})();
