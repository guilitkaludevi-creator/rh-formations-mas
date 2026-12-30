/* ==========================================================================
   Suivi Formations RH — Fondation Saint Jean de Dieu
   100% local (file:// ready) • Liquid Glass • Multi-dispositifs
   IndexedDB pour PDF/Devis/Programmes • Exports OPCO • Mails Pros & Cadres
   ========================================================================== */
(() => {
  'use strict';

  const STORAGE_KEY = 'rh_formations_state_v1';
  const STORAGE_THEME = 'rh_formations_theme_v1';
  const IDB_NAME = 'rh_formations_files_db';
  const IDB_STORE = 'files';

  const DISPOSITIFS = ['MAS', 'AJ', 'MDRA', 'MDRE', 'USEP', 'IEM', 'SAPA'];
  const MONTHS = [
    'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
    'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'
  ];
  const STATUS_META = {
    validee:   { label: 'Faite',    pill: 'emerald', icon: '✓' },
    a_venir:   { label: 'À venir',  pill: 'cyan',    icon: '⏳' },
    non_faite: { label: 'Non faite',pill: 'danger',  icon: '✗' },
    decalee:   { label: 'Décalée',  pill: 'amber',   icon: '↻' }
  };
  const ARCHIVE_TYPES = ['Devis', 'Programme', 'Convention', 'Émargement', 'Attestation'];

  /* ======================================================================
     State & Persistence
     ====================================================================== */
  function cloneSeed() {
    const seed = window.RH_SEED_DATA || { trainings: [], employees: [], enrollments: [], archives: [] };
    return JSON.parse(JSON.stringify({
      trainings: seed.trainings || [],
      employees: seed.employees || [],
      enrollments: seed.enrollments || [],
      archives: seed.archives || [],
      cadreEmails: ''
    }));
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return cloneSeed();
      const parsed = JSON.parse(raw);
      return {
        trainings: Array.isArray(parsed.trainings) ? parsed.trainings : [],
        employees: Array.isArray(parsed.employees) ? parsed.employees : [],
        enrollments: Array.isArray(parsed.enrollments) ? parsed.enrollments : [],
        archives: Array.isArray(parsed.archives) ? parsed.archives : [],
        cadreEmails: typeof parsed.cadreEmails === 'string' ? parsed.cadreEmails : ''
      };
    } catch {
      return cloneSeed();
    }
  }

  let db = loadState();
  let activeTab = 'dashboard';
  let planningLimit = 60;
  let empShowInactive = false;
  let archiveTypeFilter = '';
  let filters = { q: '', disp: '', trainingId: '', year: '', month: '', status: '' };

  function saveDB() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch (e) {
      showToast('Espace de stockage plein : pensez à sauvegarder en JSON.');
    }
    updateSidebarCounts();
  }

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  /* IndexedDB for real PDF/DOCX/XLSX/Image attachments */
  let idbPromise = null;
  function openFilesDB() {
    if (idbPromise) return idbPromise;
    idbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('No IndexedDB'));
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return idbPromise;
  }
  async function saveBlobFile(id, file) {
    try {
      const idb = await openFilesDB();
      return await new Promise((resolve, reject) => {
        const tx = idb.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(file, id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      return false;
    }
  }
  async function getBlobFile(id) {
    try {
      const idb = await openFilesDB();
      return await new Promise((resolve) => {
        const tx = idb.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }
  async function deleteBlobFile(id) {
    try {
      const idb = await openFilesDB();
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
    } catch {}
  }

  /* Helpers */
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const getEmp = (id) => db.employees.find((e) => e.id === id);
  const getTr = (id) => db.trainings.find((t) => t.id === id);
  const fmtDateFR = (iso) => {
    if (!iso) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
  };
  const fmtMoney = (n) => `${Number(n || 0).toLocaleString('fr-FR')} €`;
  const fmtSize = (b) => b > 1048576 ? `${(b / 1048576).toFixed(1)} Mo` : b > 1024 ? `${Math.round(b / 1024)} Ko` : `${b || 0} o`;
  function addDaysISO(iso, days) {
    const base = iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? new Date(iso + 'T12:00:00') : new Date();
    base.setDate(base.getDate() + days);
    return base.toISOString().slice(0, 10);
  }
  function shiftMonthsISO(iso, months) {
    const base = iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? new Date(iso + 'T12:00:00') : new Date();
    base.setMonth(base.getMonth() + months);
    return base.toISOString().slice(0, 10);
  }
  function displayDate(en) {
    if (en.startDate && en.endDate && en.startDate !== en.endDate) return `${fmtDateFR(en.startDate)} → ${fmtDateFR(en.endDate)}`;
    if (en.startDate) return en.rawDate && en.rawDate.length > 10 ? en.rawDate : fmtDateFR(en.startDate);
    return en.rawDate || 'Date à définir';
  }
  function getCadreRecipientList() {
    const fromCadres = db.employees.filter((e) => e.isCadre && e.email && e.active).map((e) => e.email.trim());
    const custom = (db.cadreEmails || '').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
    return [...new Set([...fromCadres, ...custom])];
  }

  /* Toast */
  let toastTimer = null;
  function showToast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('is-visible'), 2500);
  }

  /* Theme */
  function applyTheme(t) {
    const theme = t === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', theme);
    const desk = document.getElementById('btn-theme-desk');
    const mob = document.getElementById('btn-theme-mob');
    if (desk) desk.textContent = theme === 'dark' ? '☀️ Cristal Clair' : '🌙 Sombre Prisme';
    if (mob) mob.textContent = theme === 'dark' ? '☀️' : '🌙';
    try { localStorage.setItem(STORAGE_THEME, JSON.stringify(theme)); } catch {}
  }
  let savedTheme = 'dark';
  try { savedTheme = JSON.parse(localStorage.getItem(STORAGE_THEME) || '"dark"'); } catch {}
  applyTheme(savedTheme);
  document.getElementById('btn-theme-desk').addEventListener('click', () => applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'));
  document.getElementById('btn-theme-mob').addEventListener('click', () => applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'));

  /* Modal */
  const modalBackdrop = document.getElementById('modal-backdrop');
  const modalShell = document.getElementById('modal-shell');
  const modalTitle = document.getElementById('modal-title');
  const modalBody = document.getElementById('modal-body');
  const modalFoot = document.getElementById('modal-foot');

  function openModal({ title, bodyHTML, footHTML = '', wide = false, onOpen }) {
    modalTitle.textContent = title;
    modalBody.innerHTML = bodyHTML;
    modalFoot.innerHTML = footHTML;
    modalShell.classList.toggle('is-wide', Boolean(wide));
    modalBackdrop.classList.add('is-open');
    if (typeof onOpen === 'function') onOpen(modalBody, modalFoot);
  }
  function closeModal() {
    modalBackdrop.classList.remove('is-open');
    modalBody.innerHTML = '';
    modalFoot.innerHTML = '';
  }
  document.getElementById('modal-close').addEventListener('click', closeModal);
  modalBackdrop.addEventListener('click', (e) => { if (e.target === modalBackdrop) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && modalBackdrop.classList.contains('is-open')) closeModal(); });

  /* ======================================================================
     Global Filter Logic
     ====================================================================== */
  function getFilteredEnrollments() {
    const q = norm(filters.q);
    return db.enrollments.filter((en) => {
      if (filters.disp && en.dispositif !== filters.disp) return false;
      if (filters.trainingId && en.trainingId !== filters.trainingId) return false;
      if (filters.year && String(en.year || '') !== String(filters.year)) return false;
      if (filters.month && String(en.month || '') !== String(filters.month)) return false;
      if (filters.status && en.status !== filters.status) return false;
      if (q) {
        const emp = getEmp(en.employeeId) || {};
        const tr = getTr(en.trainingId) || {};
        const hay = norm([emp.name, emp.email, emp.unit, emp.team, tr.title, tr.organism, tr.category, en.dispositif, en.rawDate, en.startDate, en.notes, en.location].join(' '));
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));
  }

  function getFilteredEmployees() {
    const q = norm(filters.q);
    return db.employees.filter((e) => {
      if (!empShowInactive && !e.active) return false;
      if (filters.disp && e.dispositif !== filters.disp) return false;
      if (q) {
        const hay = norm([e.name, e.email, e.unit, e.team, e.dispositif, e.notes].join(' '));
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => a.name.localeCompare(b.name));
  }

  function getFilteredArchives() {
    const q = norm(filters.q);
    return db.archives.filter((a) => {
      if (archiveTypeFilter && a.type !== archiveTypeFilter) return false;
      if (filters.disp && a.dispositif !== filters.disp) return false;
      if (filters.trainingId && a.trainingId !== filters.trainingId) return false;
      if (filters.year && String(a.year || '') !== String(filters.year)) return false;
      if (q) {
        const tr = getTr(a.trainingId) || {};
        const hay = norm([a.title, a.type, a.organism, a.dispositif, a.fileName, a.notes, tr.title].join(' '));
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }

  function populateFilterControls() {
    // Dispositif pills
    const dispWrap = document.getElementById('disp-pills');
    const dispCounts = {};
    db.enrollments.forEach((en) => { dispCounts[en.dispositif] = (dispCounts[en.dispositif] || 0) + 1; });
    dispWrap.innerHTML = [`<button class="disp-pill ${!filters.disp ? 'is-active' : ''}" type="button" data-disp="">Tous (${db.enrollments.length})</button>`]
      .concat(DISPOSITIFS.map((d) => `<button class="disp-pill ${filters.disp === d ? 'is-active' : ''}" type="button" data-disp="${d}">${d}${dispCounts[d] ? ` (${dispCounts[d]})` : ''}</button>`))
      .join('');
    dispWrap.querySelectorAll('.disp-pill').forEach((p) => {
      p.addEventListener('click', () => {
        filters.disp = p.dataset.disp;
        populateFilterControls();
        renderActiveView();
      });
    });

    // Training dropdown
    const trSel = document.getElementById('flt-training');
    const curTr = filters.trainingId;
    trSel.innerHTML = `<option value="">Toutes les formations</option>` +
      [...db.trainings].sort((a, b) => a.title.localeCompare(b.title))
        .map((t) => `<option value="${t.id}" ${curTr === t.id ? 'selected' : ''}>${esc(t.title)}</option>`).join('');

    // Year dropdown
    const yrSet = new Set([2024, 2025, 2026, 2027]);
    db.enrollments.forEach((e) => { if (e.year) yrSet.add(Number(e.year)); });
    db.archives.forEach((a) => { if (a.year) yrSet.add(Number(a.year)); });
    const years = [...yrSet].sort((a, b) => b - a);
    document.getElementById('flt-year').innerHTML = `<option value="">Toutes les années</option>` +
      years.map((y) => `<option value="${y}" ${String(filters.year) === String(y) ? 'selected' : ''}>${y}</option>`).join('');

    // Month dropdown
    document.getElementById('flt-month').innerHTML = `<option value="">Tous les mois</option>` +
      MONTHS.map((m, i) => `<option value="${i + 1}" ${String(filters.month) === String(i + 1) ? 'selected' : ''}>${m}</option>`).join('');

    // Reset button visibility
    const hasFlt = Boolean(filters.q || filters.disp || filters.trainingId || filters.year || filters.month || filters.status);
    document.getElementById('btn-reset-filters').style.display = hasFlt ? 'inline-flex' : 'none';
    document.getElementById('btn-clear-search').classList.toggle('is-visible', Boolean(filters.q));
  }

  function updateSidebarCounts() {
    document.getElementById('nc-planning').textContent = db.enrollments.length;
    document.getElementById('nc-catalog').textContent = db.trainings.length;
    document.getElementById('nc-employees').textContent = db.employees.filter((e) => e.active).length;
    document.getElementById('nc-archives').textContent = db.archives.length;
  }

  /* Bind global filter inputs */
  document.getElementById('global-search').addEventListener('input', (e) => {
    filters.q = e.target.value;
    document.getElementById('btn-clear-search').classList.toggle('is-visible', Boolean(filters.q));
    document.getElementById('btn-reset-filters').style.display = (filters.q || filters.disp || filters.trainingId || filters.year || filters.month || filters.status) ? 'inline-flex' : 'none';
    renderActiveView();
  });
  document.getElementById('btn-clear-search').addEventListener('click', () => {
    filters.q = '';
    document.getElementById('global-search').value = '';
    populateFilterControls();
    renderActiveView();
  });
  document.getElementById('flt-training').addEventListener('change', (e) => { filters.trainingId = e.target.value; populateFilterControls(); renderActiveView(); });
  document.getElementById('flt-year').addEventListener('change', (e) => { filters.year = e.target.value; populateFilterControls(); renderActiveView(); });
  document.getElementById('flt-month').addEventListener('change', (e) => { filters.month = e.target.value; populateFilterControls(); renderActiveView(); });
  document.getElementById('flt-status').addEventListener('change', (e) => { filters.status = e.target.value; populateFilterControls(); renderActiveView(); });
  document.getElementById('btn-reset-filters').addEventListener('click', () => {
    filters = { q: '', disp: '', trainingId: '', year: '', month: '', status: '' };
    document.getElementById('global-search').value = '';
    document.getElementById('flt-status').value = '';
    populateFilterControls();
    renderActiveView();
  });
  document.getElementById('btn-toggle-filters').addEventListener('click', () => {
    document.getElementById('filter-selects').classList.toggle('is-hidden-mob');
  });

  /* Navigation */
  function switchTab(tab) {
    if (tab === 'more') {
      openModal({
        title: 'Autres outils RH',
        bodyHTML: `
          <button class="btn" type="button" id="m-go-arc" style="width:100%;justify-content:flex-start;">🗂️ Archives : Devis & Programmes (${db.archives.length})</button>
          <button class="btn" type="button" id="m-go-opco" style="width:100%;justify-content:flex-start;">📤 Extraction OPCO & Notifications Mails</button>
          <button class="btn btn-teal" type="button" id="m-go-bkp" style="width:100%;justify-content:flex-start;">💾 Sauvegarder la base (.json)</button>
        `,
        onOpen: (body) => {
          body.querySelector('#m-go-arc').onclick = () => { closeModal(); switchTab('archives'); };
          body.querySelector('#m-go-opco').onclick = () => { closeModal(); switchTab('opco'); };
          body.querySelector('#m-go-bkp').onclick = () => { closeModal(); exportJSONBackup(); };
        }
      });
      return;
    }
    activeTab = tab;
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === tab));
    document.querySelectorAll('.bottom-tab').forEach((b) => {
      const match = b.dataset.tab === tab || (b.dataset.tab === 'more' && (tab === 'archives' || tab === 'opco'));
      b.classList.toggle('is-active', match);
    });
    document.querySelectorAll('.view-pane').forEach((p) => p.classList.toggle('is-active', p.id === `view-${tab}`));
    renderActiveView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  function renderActiveView() {
    if (activeTab === 'dashboard') renderDashboard();
    else if (activeTab === 'planning') renderPlanning();
    else if (activeTab === 'catalog') renderCatalog();
    else if (activeTab === 'employees') renderEmployees();
    else if (activeTab === 'archives') renderArchives();
    else if (activeTab === 'opco') renderOPCO();
  }

  /* ======================================================================
     1. TABLEAU DE BORD (Animated KPIs, SVG Rings, Horizontal & Monthly Bars)
     ====================================================================== */
  function renderRingHTML(id, pct, label, strokeColor) {
    const C = 2 * Math.PI * 38;
    const clamped = Math.max(0, Math.min(100, pct));
    return `
      <div class="ring-box">
        <div class="ring-wrap">
          <svg viewBox="0 0 92 92">
            <circle class="ring-bg" cx="46" cy="46" r="38"/>
            <circle class="ring-fg" id="${id}" cx="46" cy="46" r="38" stroke="${strokeColor}"
              stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${C.toFixed(2)}"
              data-target-offset="${(C * (1 - clamped / 100)).toFixed(2)}"/>
          </svg>
          <span class="ring-center">${Math.round(clamped)}%</span>
        </div>
        <span class="ring-title">${label}</span>
      </div>`;
  }

  function renderDashboard() {
    const el = document.getElementById('view-dashboard');
    const enrs = getFilteredEnrollments();
    const activeEmps = db.employees.filter((e) => e.active && (!filters.disp || e.dispositif === filters.disp));

    const done = enrs.filter((e) => e.status === 'validee').length;
    const upcoming = enrs.filter((e) => e.status === 'a_venir' || e.status === 'decalee').length;
    const notDone = enrs.filter((e) => e.status === 'non_faite').length;
    const totalHours = enrs.filter((e) => e.status === 'validee').reduce((acc, e) => acc + Number((getTr(e.trainingId) || {}).durationHours || 0), 0);
    const totalCost = enrs.filter((e) => e.status === 'validee' && (getTr(e.trainingId) || {}).opcoEligible).reduce((acc, e) => acc + Number((getTr(e.trainingId) || {}).estimatedCost || 0), 0);

    const pctDone = enrs.length ? (done / enrs.length) * 100 : 0;

    // Security coverage (AFGSU or Incendie)
    const secIds = new Set(db.trainings.filter((t) => /afgsu|incendie/i.test(t.title)).map((t) => t.id));
    const secCovered = new Set(db.enrollments.filter((e) => secIds.has(e.trainingId) && e.status === 'validee').map((e) => e.employeeId));
    const activeSecCount = activeEmps.filter((e) => secCovered.has(e.id)).length;
    const pctSec = activeEmps.length ? (activeSecCount / activeEmps.length) * 100 : 0;

    // OPCO Eligible ratio
    const opcoCount = enrs.filter((e) => (getTr(e.trainingId) || {}).opcoEligible).length;
    const pctOpco = enrs.length ? (opcoCount / enrs.length) * 100 : 0;

    // Top trainings
    const trCounts = {};
    enrs.forEach((e) => { trCounts[e.trainingId] = (trCounts[e.trainingId] || 0) + 1; });
    const topTr = Object.entries(trCounts).sort((a, b) => b[1] - a[1]).slice(0, 7);
    const maxTr = topTr.length ? topTr[0][1] : 1;

    // Monthly bars
    const monthCounts = Array(12).fill(0);
    enrs.forEach((e) => { if (e.month >= 1 && e.month <= 12) monthCounts[e.month - 1]++; });
    const maxM = Math.max(1, ...monthCounts);

    // Alerts / Upcoming
    const alertsNonDone = enrs.filter((e) => e.status === 'non_faite').slice(0, 5);
    const alertsSoon = enrs.filter((e) => e.status === 'a_venir' || e.status === 'decalee').slice(0, 5);

    el.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Tableau de bord RH</h1>
          <p>${filters.disp ? `Dispositif ${esc(filters.disp)}` : 'Tous dispositifs'} • ${enrs.length} suivi(s) correspondant aux filtres</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-teal" type="button" id="dash-notif-cadres">👔 Notifier les cadres</button>
          <button class="btn btn-primary" type="button" id="dash-add-enr">+ Programmer / Inscrire</button>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="glass-card kpi-card"><span class="kpi-label">Pros actifs</span><span class="kpi-val">${activeEmps.length}</span><span class="kpi-sub">${db.employees.length} au total</span></div>
        <div class="glass-card kpi-card"><span class="kpi-label">Formations faites</span><span class="kpi-val" style="color:var(--emerald-text);">${done}</span><span class="kpi-sub">${Math.round(pctDone)}% validées</span></div>
        <div class="glass-card kpi-card"><span class="kpi-label">À venir / décalées</span><span class="kpi-val" style="color:var(--cyan-text);">${upcoming}</span><span class="kpi-sub">Programmées</span></div>
        <div class="glass-card kpi-card"><span class="kpi-label">Non faites / absences</span><span class="kpi-val" style="color:var(--danger-text);">${notDone}</span><span class="kpi-sub">À reprogrammer</span></div>
        <div class="glass-card kpi-card"><span class="kpi-label">Heures / Budget OPCO</span><span class="kpi-val">${Math.round(totalHours)}h</span><span class="kpi-sub">${fmtMoney(totalCost)} éligibles</span></div>
      </div>

      <div class="grid-2">
        <div class="glass-card">
          <h2 style="margin:0 0 12px;font-size:15px;">Anneaux de suivi animés</h2>
          <div class="rings-grid">
            ${renderRingHTML('ring-done', pctDone, 'Taux de validation', '#10b981')}
            ${renderRingHTML('ring-sec', pctSec, 'Sécurité (AFGSU / Incendie)', '#e04bf5')}
            ${renderRingHTML('ring-opco', pctOpco, 'Éligible OPCO', '#14b8a6')}
          </div>
        </div>

        <div class="glass-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
            <h2 style="margin:0;font-size:15px;">Répartition mensuelle</h2>
            <span class="pill">${filters.year || 'Toutes années'}</span>
          </div>
          <div class="month-chart">
            ${monthCounts.map((cnt, i) => `
              <div class="mbar-col" title="${MONTHS[i]} : ${cnt} formation(s)">
                <span class="mbar-val">${cnt || ''}</span>
                <div class="mbar-track"><div class="mbar-fill" data-target-h="${cnt ? Math.max(8, Math.round((cnt / maxM) * 100)) : 0}%"></div></div>
                <span class="mbar-lbl">${MONTHS[i].slice(0, 1)}</span>
              </div>`).join('')}
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="glass-card">
          <h2 style="margin:0 0 12px;font-size:15px;">Top formations dispensées</h2>
          <div class="hbar-list">
            ${topTr.length ? topTr.map(([tid, cnt]) => {
              const t = getTr(tid) || { title: tid };
              const w = Math.round((cnt / maxTr) * 100);
              return `<div class="hbar-row">
                <div class="hbar-head"><strong>${esc(t.title)}</strong><span>${cnt}</span></div>
                <div class="hbar-track"><div class="hbar-fill" data-target-w="${w}%"></div></div>
              </div>`;
            }).join('') : '<div class="empty-state">Aucune donnée pour ces filtres.</div>'}
          </div>
        </div>

        <div class="glass-card" style="display:flex;flex-direction:column;gap:12px;">
          <div>
            <h2 style="margin:0 0 8px;font-size:15px;">⏳ Prochaines sessions & décalages</h2>
            ${alertsSoon.length ? alertsSoon.map((en) => {
              const emp = getEmp(en.employeeId) || {};
              const tr = getTr(en.trainingId) || {};
              return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid var(--glass-border);font-size:12.5px;">
                <div style="min-width:0;"><strong>${esc(emp.name)}</strong><br><span style="color:var(--text-muted);">${esc(tr.title)} • ${esc(displayDate(en))}</span></div>
                <button class="btn btn-xs" type="button" data-act="shift" data-id="${en.id}">Décaler</button>
              </div>`;
            }).join('') : '<p style="margin:0;font-size:12.5px;color:var(--text-muted);">Aucune session à venir sur ces filtres — utilisez « + Programmer / Inscrire ».</p>'}
          </div>
          <div>
            <h2 style="margin:0 0 8px;font-size:15px;color:var(--danger-text);">⚠️ Non faites / Absences à reprogrammer</h2>
            ${alertsNonDone.length ? alertsNonDone.map((en) => {
              const emp = getEmp(en.employeeId) || {};
              const tr = getTr(en.trainingId) || {};
              return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid var(--glass-border);font-size:12.5px;">
                <div style="min-width:0;"><strong>${esc(emp.name)}</strong> <span class="pill danger">${esc(en.notes || 'Non faite')}</span><br><span style="color:var(--text-muted);">${esc(tr.title)}</span></div>
                <button class="btn btn-xs btn-amber" type="button" data-act="shift" data-id="${en.id}">Replanifier</button>
              </div>`;
            }).join('') : '<p style="margin:0;font-size:12.5px;color:var(--text-muted);">Aucune absence signalée.</p>'}
          </div>
        </div>
      </div>
    `;

    el.querySelector('#dash-add-enr').onclick = () => openEnrollModal();
    el.querySelector('#dash-notif-cadres').onclick = () => openCadreNotifyModal();
    el.querySelectorAll('[data-act="shift"]').forEach((b) => b.addEventListener('click', () => openShiftModal(b.dataset.id)));

    // Trigger smooth GPU/SVG animations next frame
    requestAnimationFrame(() => {
      el.querySelectorAll('.ring-fg').forEach((c) => { c.style.strokeDashoffset = c.dataset.targetOffset; });
      el.querySelectorAll('.hbar-fill').forEach((b) => { b.style.width = b.dataset.targetW; });
      el.querySelectorAll('.mbar-fill').forEach((b) => { b.style.height = b.dataset.targetH; });
    });
  }

  /* ======================================================================
     2. PLANNING & SUIVI (Full enrollment CRUD, Shift dates, Validate, Mail)
     ====================================================================== */
  function renderPlanning() {
    const el = document.getElementById('view-planning');
    const enrs = getFilteredEnrollments();
    const visible = enrs.slice(0, planningLimit);

    el.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Planning & Suivi des formations</h1>
          <p>${enrs.length} inscription(s) • Validez, décalez, modifiez ou notifiez en un clic</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-teal" type="button" id="pl-notif-cadres">👔 Notifier cadres</button>
          <button class="btn btn-primary" type="button" id="pl-add">+ Programmer / Inscrire</button>
        </div>
      </div>

      <div class="cards-grid">
        ${visible.length ? visible.map((en) => {
          const emp = getEmp(en.employeeId) || { name: 'Salarié supprimé', unit: '', team: '' };
          const tr = getTr(en.trainingId) || { title: 'Formation supprimée', durationHours: 0, organism: '' };
          const st = STATUS_META[en.status] || STATUS_META.validee;
          const histCount = (en.history || []).length;
          return `
            <article class="glass-card item-card is-hoverable">
              <div class="item-top">
                <div style="min-width:0;">
                  <div class="item-title">${esc(emp.name)}</div>
                  <div style="font-size:12.5px;color:var(--text-accent);font-weight:700;">${esc(tr.title)}</div>
                </div>
                <span class="pill ${st.pill}">${st.icon} ${st.label}</span>
              </div>
              <div class="item-meta">
                <span>🏢 <strong>${esc(en.dispositif)}</strong>${emp.unit ? ` • ${esc(emp.unit)}` : ''}</span>
                <span>📅 ${esc(displayDate(en))}</span>
                <span>⏱ ${tr.durationHours || 0}h</span>
                ${histCount ? `<span class="pill amber">Décalée ${histCount}×</span>` : ''}
                ${en.notifiedProAt ? `<span class="pill emerald">✉️ Pro notifié</span>` : ''}
                ${en.notifiedCadreAt ? `<span class="pill teal">👔 Cadre notifié</span>` : ''}
              </div>
              ${en.notes ? `<div style="font-size:12px;color:var(--text-muted);font-style:italic;">💬 ${esc(en.notes)}</div>` : ''}
              <div class="item-actions">
                <button class="btn btn-xs ${en.status === 'validee' ? 'btn-emerald' : ''}" type="button" data-p="status" data-val="validee" data-id="${en.id}">✓ Faite</button>
                <button class="btn btn-xs ${en.status === 'non_faite' ? 'btn-danger' : ''}" type="button" data-p="status" data-val="non_faite" data-id="${en.id}">✗ Non faite</button>
                <button class="btn btn-xs" type="button" data-p="status" data-val="a_venir" data-id="${en.id}">⏳ À venir</button>
                <button class="btn btn-xs btn-amber" type="button" data-p="shift" data-id="${en.id}">↻ Décaler</button>
                <button class="btn btn-xs" type="button" data-p="mail-pro" data-id="${en.id}">✉️ Pro</button>
                <button class="btn btn-xs" type="button" data-p="mail-cadre" data-id="${en.id}">👔 Cadre</button>
                <button class="btn btn-xs btn-danger" type="button" data-p="del" data-id="${en.id}" title="Supprimer">🗑</button>
              </div>
            </article>`;
        }).join('') : '<div class="glass-card empty-state" style="grid-column:1/-1;">Aucune formation trouvée avec ces filtres.</div>'}
      </div>

      ${enrs.length > planningLimit ? `<div style="text-align:center;"><button class="btn" type="button" id="btn-load-more">Afficher plus (${enrs.length - planningLimit} restantes)</button></div>` : ''}
    `;

    el.querySelector('#pl-add').onclick = () => openEnrollModal();
    el.querySelector('#pl-notif-cadres').onclick = () => openCadreNotifyModal();
    el.querySelector('#btn-load-more')?.addEventListener('click', () => { planningLimit += 60; renderPlanning(); });

    el.querySelectorAll('[data-p="status"]').forEach((b) => b.addEventListener('click', () => {
      const en = db.enrollments.find((x) => x.id === b.dataset.id);
      if (!en) return;
      en.status = b.dataset.val;
      saveDB();
      showToast(`Statut mis à jour : ${STATUS_META[en.status].label}`);
      renderPlanning();
    }));
    el.querySelectorAll('[data-p="shift"]').forEach((b) => b.addEventListener('click', () => openShiftModal(b.dataset.id)));
    el.querySelectorAll('[data-p="mail-pro"]').forEach((b) => b.addEventListener('click', () => openProNotifyModal(b.dataset.id)));
    el.querySelectorAll('[data-p="mail-cadre"]').forEach((b) => b.addEventListener('click', () => openCadreNotifyModal(b.dataset.id)));
    el.querySelectorAll('[data-p="del"]').forEach((b) => b.addEventListener('click', () => {
      if (!confirm('Supprimer définitivement cette inscription ?')) return;
      db.enrollments = db.enrollments.filter((x) => x.id !== b.dataset.id);
      saveDB();
      showToast('Inscription supprimée.');
      renderPlanning();
    }));
  }

  /* ======================================================================
     3. CATALOGUE FORMATIONS (CRUD + Coverage Bars)
     ====================================================================== */
  function renderCatalog() {
    const el = document.getElementById('view-catalog');
    const q = norm(filters.q);
    const activeTotal = Math.max(1, db.employees.filter((e) => e.active && (!filters.disp || e.dispositif === filters.disp)).length);
    const list = db.trainings.filter((t) => {
      if (filters.trainingId && t.id !== filters.trainingId) return false;
      if (q && !norm([t.title, t.category, t.organism, t.notes].join(' ')).includes(q)) return false;
      return true;
    }).sort((a, b) => a.title.localeCompare(b.title));

    el.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Catalogue des formations</h1>
          <p>${list.length} formation(s) • Ajoutez vos nouvelles formations au fur et à mesure</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" type="button" id="cat-add">+ Nouvelle formation</button>
        </div>
      </div>

      <div class="cards-grid">
        ${list.map((t) => {
          const tEnrs = db.enrollments.filter((e) => e.trainingId === t.id && (!filters.disp || e.dispositif === filters.disp));
          const donePeople = new Set(tEnrs.filter((e) => e.status === 'validee').map((e) => e.employeeId)).size;
          const upPeople = tEnrs.filter((e) => e.status === 'a_venir' || e.status === 'decalee').length;
          const arcCount = db.archives.filter((a) => a.trainingId === t.id).length;
          const pct = Math.min(100, Math.round((donePeople / activeTotal) * 100));
          return `
            <article class="glass-card item-card is-hoverable">
              <div class="item-top">
                <div style="min-width:0;">
                  <div class="item-title">${esc(t.title)}</div>
                  <div style="font-size:11.8px;color:var(--text-muted);">${esc(t.category)} • ${esc(t.organism)}</div>
                </div>
                ${t.opcoEligible ? '<span class="pill teal">OPCO</span>' : '<span class="pill">Interne</span>'}
              </div>
              <div class="item-meta">
                <span>⏱ ${t.durationHours}h</span>
                <span>💶 ${fmtMoney(t.estimatedCost)}/pro</span>
                ${t.validityYears ? `<span>🔁 Recyclage ${t.validityYears} an${t.validityYears > 1 ? 's' : ''}</span>` : ''}
                ${arcCount ? `<span class="pill accent">📎 ${arcCount} doc(s)</span>` : ''}
              </div>
              <div class="hbar-row">
                <div class="hbar-head"><span>Couverture pros actifs</span><strong>${donePeople} fait(s) (${pct}%)${upPeople ? ` • ${upPeople} prévu(s)` : ''}</strong></div>
                <div class="hbar-track"><div class="hbar-fill emerald" style="width:${pct}%;"></div></div>
              </div>
              <div class="item-actions">
                <button class="btn btn-xs btn-primary" type="button" data-c="enroll" data-id="${t.id}">+ Inscrire pros</button>
                <button class="btn btn-xs" type="button" data-c="filter" data-id="${t.id}">Voir inscrits</button>
                <button class="btn btn-xs" type="button" data-c="edit" data-id="${t.id}">Modifier</button>
                <button class="btn btn-xs btn-danger" type="button" data-c="del" data-id="${t.id}">🗑</button>
              </div>
            </article>`;
        }).join('')}
      </div>
    `;

    el.querySelector('#cat-add').onclick = () => openTrainingModal(null);
    el.querySelectorAll('[data-c="enroll"]').forEach((b) => b.addEventListener('click', () => openEnrollModal(b.dataset.id)));
    el.querySelectorAll('[data-c="filter"]').forEach((b) => b.addEventListener('click', () => {
      filters.trainingId = b.dataset.id;
      populateFilterControls();
      switchTab('planning');
    }));
    el.querySelectorAll('[data-c="edit"]').forEach((b) => b.addEventListener('click', () => openTrainingModal(b.dataset.id)));
    el.querySelectorAll('[data-c="del"]').forEach((b) => b.addEventListener('click', () => {
      const cnt = db.enrollments.filter((e) => e.trainingId === b.dataset.id).length;
      if (!confirm(`Supprimer cette formation ?${cnt ? ` (${cnt} inscription(s) liée(s) seront aussi supprimées.)` : ''}`)) return;
      db.trainings = db.trainings.filter((t) => t.id !== b.dataset.id);
      db.enrollments = db.enrollments.filter((e) => e.trainingId !== b.dataset.id);
      saveDB();
      populateFilterControls();
      renderCatalog();
      showToast('Formation supprimée.');
    }));
  }

  /* ======================================================================
     4. GESTION DES PROS RH (CRUD + Fiche Salarié)
     ====================================================================== */
  function renderEmployees() {
    const el = document.getElementById('view-employees');
    const emps = getFilteredEmployees();

    el.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Gestion des Professionnels (RH)</h1>
          <p>${emps.length} salarié(s) affiché(s) • Cliquez sur un pro pour voir sa fiche complète</p>
        </div>
        <div class="page-actions">
          <label class="btn btn-sm" style="cursor:pointer;">
            <input type="checkbox" id="chk-inactive" ${empShowInactive ? 'checked' : ''} style="accent-color:var(--fuchsia);">
            <span>Afficher inactifs (${db.employees.filter((e) => !e.active).length})</span>
          </label>
          <button class="btn btn-primary" type="button" id="emp-add">+ Ajouter un pro</button>
        </div>
      </div>

      <div class="cards-grid">
        ${emps.length ? emps.map((e) => {
          const eEnrs = db.enrollments.filter((x) => x.employeeId === e.id);
          const done = eEnrs.filter((x) => x.status === 'validee').length;
          const up = eEnrs.filter((x) => x.status === 'a_venir' || x.status === 'decalee').length;
          const miss = eEnrs.filter((x) => x.status === 'non_faite').length;
          return `
            <article class="glass-card item-card is-hoverable" style="${!e.active ? 'opacity:0.62;' : ''}">
              <div class="item-top">
                <div style="min-width:0;">
                  <div class="item-title">${esc(e.name)}</div>
                  <div style="font-size:11.8px;color:var(--text-muted);">${esc(e.team)} • ${esc(e.unit)}</div>
                </div>
                <div style="display:flex;gap:5px;flex-wrap:wrap;">
                  <span class="pill accent">${esc(e.dispositif)}</span>
                  ${e.isCadre ? '<span class="pill teal">Cadre</span>' : ''}
                  ${!e.active ? '<span class="pill danger">Inactif</span>' : ''}
                </div>
              </div>
              <div class="item-meta">
                <span>✓ ${done} faite(s)</span>
                ${up ? `<span style="color:var(--cyan-text);">⏳ ${up} à venir</span>` : ''}
                ${miss ? `<span style="color:var(--danger-text);">✗ ${miss} non faite(s)</span>` : ''}
                ${e.email ? `<span>✉️ ${esc(e.email)}</span>` : '<span style="color:var(--amber-text);">Email non renseigné</span>'}
              </div>
              <div class="item-actions">
                <button class="btn btn-xs btn-primary" type="button" data-e="sheet" data-id="${e.id}">Fiche RH</button>
                <button class="btn btn-xs" type="button" data-e="enroll" data-id="${e.id}">+ Inscrire</button>
                <button class="btn btn-xs" type="button" data-e="edit" data-id="${e.id}">Modifier</button>
                <button class="btn btn-xs btn-danger" type="button" data-e="del" data-id="${e.id}">🗑</button>
              </div>
            </article>`;
        }).join('') : '<div class="glass-card empty-state" style="grid-column:1/-1;">Aucun professionnel trouvé.</div>'}
      </div>
    `;

    el.querySelector('#chk-inactive').addEventListener('change', (ev) => { empShowInactive = ev.target.checked; renderEmployees(); });
    el.querySelector('#emp-add').onclick = () => openEmployeeModal(null);
    el.querySelectorAll('[data-e="sheet"]').forEach((b) => b.addEventListener('click', () => openEmployeeSheet(b.dataset.id)));
    el.querySelectorAll('[data-e="enroll"]').forEach((b) => b.addEventListener('click', () => openEnrollModal(null, b.dataset.id)));
    el.querySelectorAll('[data-e="edit"]').forEach((b) => b.addEventListener('click', () => openEmployeeModal(b.dataset.id)));
    el.querySelectorAll('[data-e="del"]').forEach((b) => b.addEventListener('click', () => {
      if (!confirm('Supprimer ce professionnel et ses inscriptions ?')) return;
      db.employees = db.employees.filter((x) => x.id !== b.dataset.id);
      db.enrollments = db.enrollments.filter((x) => x.employeeId !== b.dataset.id);
      saveDB();
      renderEmployees();
      showToast('Professionnel supprimé.');
    }));
  }

  /* ======================================================================
     5. ARCHIVES (DEVIS, PROGRAMMES, CONVENTIONS, ÉMARGEMENTS, ATTESTATIONS)
     ====================================================================== */
  function renderArchives() {
    const el = document.getElementById('view-archives');
    const list = getFilteredArchives();

    el.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Archives : Devis & Programmes</h1>
          <p>${list.length} document(s) • Fichiers PDF/DOCX/XLSX/Images stockés localement dans votre navigateur</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" type="button" id="arc-add">+ Archiver un document</button>
        </div>
      </div>

      <div class="disp-pills">
        <button class="disp-pill ${!archiveTypeFilter ? 'is-active' : ''}" type="button" data-at="">Tous types</button>
        ${ARCHIVE_TYPES.map((ty) => `<button class="disp-pill ${archiveTypeFilter === ty ? 'is-active' : ''}" type="button" data-at="${ty}">${ty}</button>`).join('')}
      </div>

      <div class="cards-grid">
        ${list.length ? list.map((a) => {
          const tr = getTr(a.trainingId);
          return `
            <article class="glass-card item-card is-hoverable">
              <div class="item-top">
                <div style="min-width:0;">
                  <div class="item-title">${esc(a.title)}</div>
                  <div style="font-size:11.8px;color:var(--text-muted);">${esc(a.organism || 'Organisme non précisé')}${tr ? ` • ${esc(tr.title)}` : ''}</div>
                </div>
                <span class="pill accent">${esc(a.type)}</span>
              </div>
              <div class="item-meta">
                <span>🏢 ${esc(a.dispositif || '—')}</span>
                <span>📅 ${esc(a.year || '—')}</span>
                ${a.amount ? `<span>💶 ${fmtMoney(a.amount)}</span>` : ''}
                <span class="pill ${a.status === 'Validé' ? 'emerald' : 'amber'}">${esc(a.status || 'Archivé')}</span>
                ${a.hasBlob ? `<span class="pill teal">📎 ${esc(a.fileName)} (${fmtSize(a.fileSize)})</span>` : '<span class="pill">Sans pièce jointe</span>'}
              </div>
              ${a.notes ? `<div style="font-size:12px;color:var(--text-muted);">${esc(a.notes)}</div>` : ''}
              <div class="item-actions">
                ${a.hasBlob ? `<button class="btn btn-xs btn-teal" type="button" data-a="open" data-id="${a.id}">Ouvrir / Télécharger</button>` : ''}
                <button class="btn btn-xs" type="button" data-a="edit" data-id="${a.id}">Modifier</button>
                <button class="btn btn-xs btn-danger" type="button" data-a="del" data-id="${a.id}">🗑</button>
              </div>
            </article>`;
        }).join('') : '<div class="glass-card empty-state" style="grid-column:1/-1;">Aucun document archivé pour ces filtres.</div>'}
      </div>
    `;

    el.querySelectorAll('[data-at]').forEach((b) => b.addEventListener('click', () => { archiveTypeFilter = b.dataset.at; renderArchives(); }));
    el.querySelector('#arc-add').onclick = () => openArchiveModal(null);
    el.querySelectorAll('[data-a="open"]').forEach((b) => b.addEventListener('click', async () => {
      const arc = db.archives.find((x) => x.id === b.dataset.id);
      if (!arc) return;
      const file = await getBlobFile(arc.id);
      if (!file) { showToast('Fichier introuvable dans ce navigateur.'); return; }
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = arc.fileName || 'document';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }));
    el.querySelectorAll('[data-a="edit"]').forEach((b) => b.addEventListener('click', () => openArchiveModal(b.dataset.id)));
    el.querySelectorAll('[data-a="del"]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Supprimer cette archive et sa pièce jointe ?')) return;
      await deleteBlobFile(b.dataset.id);
      db.archives = db.archives.filter((x) => x.id !== b.dataset.id);
      saveDB();
      renderArchives();
      showToast('Archive supprimée.');
    }));
  }

  /* ======================================================================
     6. EXTRACTION OPCO & NOTIFICATIONS MAILS (PROS & CADRES)
     ====================================================================== */
  function renderOPCO() {
    const el = document.getElementById('view-opco');
    const enrs = getFilteredEnrollments();
    const uniqEmps = new Set(enrs.map((e) => e.employeeId)).size;
    const totalH = enrs.reduce((acc, e) => acc + Number((getTr(e.trainingId) || {}).durationHours || 0), 0);
    const totalE = enrs.reduce((acc, e) => acc + Number((getTr(e.trainingId) || {}).estimatedCost || 0), 0);

    el.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Extraction OPCO & Centre de Notifications</h1>
          <p>Les exports et mails reflètent exactement vos filtres actifs (${filters.disp || 'Tous dispositifs'}, ${filters.year || 'Toutes années'})</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-emerald" type="button" id="opco-csv">📥 Export CSV OPCO (Excel)</button>
          <button class="btn btn-primary" type="button" id="opco-print">🖨️ Rapport PDF / Imprimer</button>
        </div>
      </div>

      <div class="kpi-grid" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr));">
        <div class="glass-card kpi-card"><span class="kpi-label">Lignes exportées</span><span class="kpi-val">${enrs.length}</span></div>
        <div class="glass-card kpi-card"><span class="kpi-label">Salariés uniques</span><span class="kpi-val">${uniqEmps}</span></div>
        <div class="glass-card kpi-card"><span class="kpi-label">Heures totales</span><span class="kpi-val">${Math.round(totalH)}h</span></div>
        <div class="glass-card kpi-card"><span class="kpi-label">Coût total estimé</span><span class="kpi-val">${fmtMoney(totalE)}</span></div>
      </div>

      <div class="grid-2" id="opco-notif-section">
        <div class="glass-card" style="display:flex;flex-direction:column;gap:9px;">
          <h2 style="margin:0;font-size:15px;">✉️ Notifications Email (Outlook)</h2>
          <p style="margin:0;font-size:12.5px;color:var(--text-secondary);">Préparez un mail complet pour prévenir les salariés inscrits ou informer les cadres des départs en formation (compatible Outlook / copier-coller Teams).</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-teal" type="button" id="opco-mail-cadres">👔 Notifier les cadres (départs filtrés)</button>
            <button class="btn btn-primary" type="button" id="opco-mail-pros">✉️ Notifier les pros filtrés</button>
          </div>
          <div>
            <label class="field-label" for="default-cadre-emails">Emails cadres par défaut (séparés par virgule)</label>
            <input class="input" id="default-cadre-emails" type="text" value="${esc(db.cadreEmails || '')}" placeholder="cadre1@fondation-sjd.fr, cadre2@fondation-sjd.fr">
          </div>
        </div>

        <div class="glass-card" style="display:flex;flex-direction:column;gap:9px;">
          <h2 style="margin:0;font-size:15px;">💾 Sauvegarde & Restauration de la base RH</h2>
          <p style="margin:0;font-size:12.5px;color:var(--text-secondary);">Vos modifications sont sauvegardées localement. Pensez à exporter une sauvegarde JSON régulièrement ou pour transférer vers un autre PC.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-emerald" type="button" id="opco-bkp-export">💾 Exporter JSON</button>
            <button class="btn" type="button" id="opco-bkp-import">📂 Importer JSON</button>
            <button class="btn btn-danger" type="button" id="opco-reset-seed">↺ Réinitialiser Excel</button>
          </div>
        </div>
      </div>

      <div class="glass-card">
        <h2 style="margin:0 0 10px;font-size:15px;">Prévisualisation extraction OPCO (${Math.min(100, enrs.length)} / ${enrs.length} lignes)</h2>
        <div class="table-wrap">
          <table class="rh-table">
            <thead>
              <tr>
                <th>Dispositif</th><th>Unité</th><th>Salarié</th><th>Formation</th><th>Organisme</th><th>Dates</th><th>Durée</th><th>Coût</th><th>OPCO</th><th>Statut</th>
              </tr>
            </thead>
            <tbody>
              ${enrs.slice(0, 100).map((en) => {
                const emp = getEmp(en.employeeId) || {};
                const tr = getTr(en.trainingId) || {};
                const st = STATUS_META[en.status] || STATUS_META.validee;
                return `<tr>
                  <td>${esc(en.dispositif)}</td>
                  <td>${esc(emp.unit || '')}</td>
                  <td><strong>${esc(emp.name || '')}</strong></td>
                  <td>${esc(tr.title || '')}</td>
                  <td>${esc(tr.organism || '')}</td>
                  <td>${esc(displayDate(en))}</td>
                  <td style="white-space:nowrap;">${tr.durationHours || 0}h</td>
                  <td style="white-space:nowrap;">${fmtMoney(tr.estimatedCost || 0)}</td>
                  <td>${tr.opcoEligible ? 'Oui' : 'Non'}</td>
                  <td><span class="pill ${st.pill}">${st.label}</span></td>
                </tr>`;
              }).join('') || '<tr><td colspan="10" style="text-align:center;color:var(--text-muted);">Aucune ligne sur ces filtres.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

    el.querySelector('#default-cadre-emails').addEventListener('change', (e) => { db.cadreEmails = e.target.value; saveDB(); showToast('Emails cadres mémorisés.'); });
    el.querySelector('#opco-csv').onclick = () => exportOPCOCSV(enrs);
    el.querySelector('#opco-print').onclick = () => window.print();
    el.querySelector('#opco-mail-cadres').onclick = () => openCadreNotifyModal(null, enrs);
    el.querySelector('#opco-mail-pros').onclick = () => openBatchProNotifyModal(enrs);
    el.querySelector('#opco-bkp-export').onclick = exportJSONBackup;
    el.querySelector('#opco-bkp-import').onclick = () => document.getElementById('import-json-input').click();
    el.querySelector('#opco-reset-seed').onclick = () => {
      if (!confirm('Réinitialiser toutes les données à partir de l’Excel initial ? (Vos ajouts locaux non exportés seront perdus.)')) return;
      db = cloneSeed();
      saveDB();
      populateFilterControls();
      renderOPCO();
      showToast('Base réinitialisée depuis Excel.');
    };
  }

  function exportOPCOCSV(enrs) {
    const header = ['Dispositif','Unité','Équipe','Salarié','Email','Formation','Organisme','Date début','Date fin','Dates détail','Année','Mois','Durée (h)','Coût estimé (€)','Éligible OPCO','Statut','Commentaire','Notifié Pro','Notifié Cadre'];
    const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = enrs.map((en) => {
      const emp = getEmp(en.employeeId) || {};
      const tr = getTr(en.trainingId) || {};
      const st = STATUS_META[en.status] || STATUS_META.validee;
      return [
        en.dispositif, emp.unit, emp.team, emp.name, emp.email,
        tr.title, tr.organism, en.startDate, en.endDate, en.rawDate,
        en.year || '', en.month ? MONTHS[en.month - 1] : '',
        tr.durationHours || 0, tr.estimatedCost || 0, tr.opcoEligible ? 'Oui' : 'Non',
        st.label, en.notes || '', en.notifiedProAt ? fmtDateFR(en.notifiedProAt.slice(0,10)) : '', en.notifiedCadreAt ? fmtDateFR(en.notifiedCadreAt.slice(0,10)) : ''
      ].map(csvCell).join(';');
    });
    const csv = '\uFEFF' + [header.map(csvCell).join(';'), ...rows].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `extraction-opco-${filters.disp || 'tous'}-${filters.year || 'all'}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    showToast(`CSV OPCO exporté (${enrs.length} lignes).`);
  }

  function exportJSONBackup() {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), ...db }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sauvegarde-rh-formations-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    showToast('Sauvegarde JSON téléchargée.');
  }
  document.getElementById('btn-backup-quick').onclick = exportJSONBackup;
  document.getElementById('import-json-input').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!Array.isArray(parsed.employees) || !Array.isArray(parsed.trainings)) throw new Error('Invalid');
        db = {
          trainings: parsed.trainings,
          employees: parsed.employees,
          enrollments: parsed.enrollments || [],
          archives: parsed.archives || [],
          cadreEmails: parsed.cadreEmails || ''
        };
        saveDB();
        populateFilterControls();
        renderActiveView();
        showToast('Sauvegarde JSON restaurée.');
      } catch {
        showToast('Fichier JSON invalide.');
      }
      e.target.value = '';
    };
    reader.readAsText(file, 'utf-8');
  });

  /* ======================================================================
     MODALS : Enroll, Shift/Reschedule, Training CRUD, Employee CRUD, Sheet,
              Archive CRUD, Pro & Cadre Email Notifications
     ====================================================================== */
  function openEnrollModal(preTrainingId = null, preEmployeeId = null) {
    const trOpts = [...db.trainings].sort((a, b) => a.title.localeCompare(b.title))
      .map((t) => `<option value="${t.id}" ${t.id === preTrainingId ? 'selected' : ''}>${esc(t.title)}</option>`).join('');
    const dispOpts = DISPOSITIFS.map((d) => `<option value="${d}" ${(filters.disp || 'MAS') === d ? 'selected' : ''}>${d}</option>`).join('');
    const today = new Date().toISOString().slice(0, 10);

    openModal({
      title: 'Programmer une formation / Inscrire des pros',
      wide: true,
      bodyHTML: `
        <div class="form-grid">
          <div>
            <label class="field-label">Formation *</label>
            <select class="select" id="en-tr">${trOpts}</select>
          </div>
          <div>
            <label class="field-label">Dispositif *</label>
            <select class="select" id="en-disp">${dispOpts}</select>
          </div>
          <div>
            <label class="field-label">Date de début *</label>
            <input class="input" id="en-start" type="date" value="${today}">
          </div>
          <div>
            <label class="field-label">Date de fin</label>
            <input class="input" id="en-end" type="date" value="${today}">
          </div>
          <div>
            <label class="field-label">Statut initial</label>
            <select class="select" id="en-status">
              <option value="a_venir">⏳ À venir / Programmée</option>
              <option value="validee">✓ Faite / Validée</option>
              <option value="non_faite">✗ Non faite / Absence</option>
            </select>
          </div>
          <div>
            <label class="field-label">Lieu / Salle</label>
            <input class="input" id="en-loc" type="text" placeholder="Ex. Salle de réunion MAS, CESU…">
          </div>
        </div>
        <div>
          <label class="field-label">Commentaire / Horaires</label>
          <input class="input" id="en-notes" type="text" placeholder="Ex. 9h–17h, repas inclus, convocations envoyées…">
        </div>
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:5px;">
            <label class="field-label" style="margin:0;">Sélectionner le(s) professionnel(s) *</label>
            <input class="input" id="en-emp-search" type="search" placeholder="Filtrer par nom / équipe…" style="max-width:220px;min-height:30px;padding:4px 10px;font-size:12px;">
          </div>
          <div class="emp-pick-list" id="en-emp-list"></div>
        </div>
      `,
      footHTML: `<button class="btn" type="button" id="m-cancel">Annuler</button><button class="btn btn-primary" type="button" id="m-save">Inscrire & Programmer</button>`,
      onOpen: (body, foot) => {
        const listEl = body.querySelector('#en-emp-list');
        const selected = new Set(preEmployeeId ? [preEmployeeId] : []);
        const renderPick = (q = '') => {
          const nq = norm(q);
          listEl.innerHTML = db.employees
            .filter((e) => e.active && (!nq || norm([e.name, e.team, e.unit, e.dispositif].join(' ')).includes(nq)))
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((e) => `<label class="emp-pick-row"><input type="checkbox" value="${e.id}" ${selected.has(e.id) ? 'checked' : ''}><span><strong>${esc(e.name)}</strong> — <span style="color:var(--text-muted);">${esc(e.dispositif)} • ${esc(e.team)} (${esc(e.unit)})</span></span></label>`)
            .join('');
          listEl.querySelectorAll('input').forEach((chk) => {
            chk.onchange = () => { if (chk.checked) selected.add(chk.value); else selected.delete(chk.value); };
          });
        };
        renderPick();
        body.querySelector('#en-emp-search').oninput = (e) => renderPick(e.target.value);
        foot.querySelector('#m-cancel').onclick = closeModal;
        foot.querySelector('#m-save').onclick = () => {
          if (!selected.size) { showToast('Sélectionnez au moins un professionnel.'); return; }
          const tid = body.querySelector('#en-tr').value;
          const disp = body.querySelector('#en-disp').value;
          const s = body.querySelector('#en-start').value;
          const e = body.querySelector('#en-end').value || s;
          const st = body.querySelector('#en-status').value;
          const loc = body.querySelector('#en-loc').value.trim();
          const nt = body.querySelector('#en-notes').value.trim();
          const d = s ? new Date(s + 'T12:00:00') : null;
          selected.forEach((empId) => {
            db.enrollments.unshift({
              id: uid('enr'),
              employeeId: empId,
              trainingId: tid,
              dispositif: disp,
              startDate: s,
              endDate: e,
              rawDate: s === e ? fmtDateFR(s) : `${fmtDateFR(s)} au ${fmtDateFR(e)}`,
              year: d ? d.getFullYear() : null,
              month: d ? d.getMonth() + 1 : null,
              status: st,
              location: loc,
              notes: nt,
              history: [],
              notifiedProAt: null,
              notifiedCadreAt: null
            });
          });
          saveDB();
          populateFilterControls();
          closeModal();
          renderActiveView();
          showToast(`${selected.size} inscription(s) créée(s) !`);
        };
      }
    });
  }

  function openShiftModal(enrId) {
    const en = db.enrollments.find((x) => x.id === enrId);
    if (!en) return;
    const emp = getEmp(en.employeeId) || {};
    const tr = getTr(en.trainingId) || {};
    const baseStart = en.startDate || new Date().toISOString().slice(0, 10);
    const baseEnd = en.endDate || baseStart;

    openModal({
      title: `Décaler / Modifier la date — ${emp.name || ''}`,
      bodyHTML: `
        <div style="font-size:13px;color:var(--text-secondary);"><strong>${esc(tr.title)}</strong><br>Date actuelle : <span class="pill amber">${esc(displayDate(en))}</span></div>
        <div style="display:flex;gap:7px;flex-wrap:wrap;">
          <button class="btn btn-sm" type="button" data-shift="7">+1 semaine</button>
          <button class="btn btn-sm" type="button" data-shift="14">+2 semaines</button>
          <button class="btn btn-sm" type="button" data-shift="30">+1 mois</button>
        </div>
        <div class="form-grid">
          <div><label class="field-label">Nouvelle date début</label><input class="input" id="sh-start" type="date" value="${esc(baseStart)}"></div>
          <div><label class="field-label">Nouvelle date fin</label><input class="input" id="sh-end" type="date" value="${esc(baseEnd)}"></div>
        </div>
        <div class="form-grid">
          <div>
            <label class="field-label">Nouveau statut</label>
            <select class="select" id="sh-status">
              <option value="decalee" selected>↻ Décalée</option>
              <option value="a_venir">⏳ À venir / Reprogrammée</option>
              <option value="validee">✓ Faite</option>
              <option value="non_faite">✗ Non faite</option>
            </select>
          </div>
          <div><label class="field-label">Motif du décalage</label><input class="input" id="sh-reason" type="text" placeholder="Ex. arrêt maladie, report organisme…"></div>
        </div>
        ${(en.history || []).length ? `<div style="font-size:11.5px;color:var(--text-muted);"><strong>Historique :</strong> ${(en.history || []).map((h) => `${esc(h.oldDate)} (${esc(h.reason || 'modifié')})`).join(' • ')}</div>` : ''}
      `,
      footHTML: `<button class="btn" type="button" id="m-cancel">Annuler</button><button class="btn btn-primary" type="button" id="m-save">Enregistrer la nouvelle date</button>`,
      onOpen: (body, foot) => {
        const sIn = body.querySelector('#sh-start');
        const eIn = body.querySelector('#sh-end');
        body.querySelectorAll('[data-shift]').forEach((b) => {
          b.onclick = () => {
            const d = Number(b.dataset.shift);
            if (d === 30) { sIn.value = shiftMonthsISO(sIn.value, 1); eIn.value = shiftMonthsISO(eIn.value, 1); }
            else { sIn.value = addDaysISO(sIn.value, d); eIn.value = addDaysISO(eIn.value, d); }
          };
        });
        foot.querySelector('#m-cancel').onclick = closeModal;
        foot.querySelector('#m-save').onclick = () => {
          const ns = sIn.value, ne = eIn.value || ns;
          const reason = body.querySelector('#sh-reason').value.trim();
          en.history = en.history || [];
          en.history.push({ oldDate: displayDate(en), changedAt: new Date().toISOString(), reason });
          en.startDate = ns;
          en.endDate = ne;
          en.rawDate = ns === ne ? fmtDateFR(ns) : `${fmtDateFR(ns)} au ${fmtDateFR(ne)}`;
          const d = ns ? new Date(ns + 'T12:00:00') : null;
          en.year = d ? d.getFullYear() : en.year;
          en.month = d ? d.getMonth() + 1 : en.month;
          en.status = body.querySelector('#sh-status').value;
          if (reason) en.notes = reason;
          saveDB();
          populateFilterControls();
          closeModal();
          renderActiveView();
          showToast('Formation décalée & historique sauvegardé.');
        };
      }
    });
  }

  function openTrainingModal(trId) {
    const t = trId ? getTr(trId) : { title: '', category: 'Soin & Hygiène', organism: '', durationHours: 7, estimatedCost: 300, opcoEligible: true, validityYears: 0, notes: '' };
    openModal({
      title: trId ? 'Modifier la formation' : 'Nouvelle formation au catalogue',
      bodyHTML: `
        <div><label class="field-label">Intitulé de la formation *</label><input class="input" id="tr-title" type="text" value="${esc(t.title)}" placeholder="Ex. Manutention des malades"></div>
        <div class="form-grid">
          <div><label class="field-label">Catégorie</label><input class="input" id="tr-cat" type="text" value="${esc(t.category)}"></div>
          <div><label class="field-label">Organisme</label><input class="input" id="tr-org" type="text" value="${esc(t.organism)}"></div>
          <div><label class="field-label">Durée (heures)</label><input class="input" id="tr-hrs" type="number" step="0.5" value="${t.durationHours}"></div>
          <div><label class="field-label">Coût estimé / salarié (€)</label><input class="input" id="tr-cost" type="number" step="10" value="${t.estimatedCost}"></div>
          <div><label class="field-label">Validité / recyclage (ans, 0 = aucun)</label><input class="input" id="tr-val" type="number" min="0" value="${t.validityYears || 0}"></div>
          <div style="display:flex;align-items:flex-end;padding-bottom:6px;"><label style="display:flex;align-items:center;gap:8px;font-size:13px;font-weight:700;"><input type="checkbox" id="tr-opco" ${t.opcoEligible ? 'checked' : ''} style="accent-color:var(--teal);width:17px;height:17px;"> Éligible OPCO</label></div>
        </div>
        <div><label class="field-label">Notes / prérequis</label><textarea class="textarea" id="tr-notes">${esc(t.notes || '')}</textarea></div>
      `,
      footHTML: `<button class="btn" type="button" id="m-cancel">Annuler</button><button class="btn btn-primary" type="button" id="m-save">Enregistrer</button>`,
      onOpen: (body, foot) => {
        foot.querySelector('#m-cancel').onclick = closeModal;
        foot.querySelector('#m-save').onclick = () => {
          const title = body.querySelector('#tr-title').value.trim();
          if (!title) { showToast('L’intitulé est obligatoire.'); return; }
          const obj = {
            id: trId || uid('tr'),
            title,
            category: body.querySelector('#tr-cat').value.trim() || 'Autre',
            organism: body.querySelector('#tr-org').value.trim() || 'À préciser',
            durationHours: parseFloat(body.querySelector('#tr-hrs').value) || 0,
            estimatedCost: parseFloat(body.querySelector('#tr-cost').value) || 0,
            validityYears: parseInt(body.querySelector('#tr-val').value, 10) || 0,
            opcoEligible: body.querySelector('#tr-opco').checked,
            targetDispositifs: DISPOSITIFS,
            notes: body.querySelector('#tr-notes').value.trim()
          };
          if (trId) db.trainings = db.trainings.map((x) => x.id === trId ? obj : x);
          else db.trainings.push(obj);
          saveDB();
          populateFilterControls();
          closeModal();
          renderActiveView();
          showToast(trId ? 'Formation modifiée.' : 'Nouvelle formation ajoutée !');
        };
      }
    });
  }

  function openEmployeeModal(empId) {
    const e = empId ? getEmp(empId) : { name: '', email: '', dispositif: filters.disp || 'MAS', unit: '', team: '', isCadre: false, cadreEmail: '', active: true, notes: '' };
    openModal({
      title: empId ? 'Modifier la fiche pro' : 'Ajouter un professionnel (RH)',
      bodyHTML: `
        <div class="form-grid">
          <div><label class="field-label">Nom & Prénom *</label><input class="input" id="ep-name" type="text" value="${esc(e.name)}"></div>
          <div><label class="field-label">Email professionnel</label><input class="input" id="ep-email" type="email" value="${esc(e.email || '')}" placeholder="prenom.nom@fondation-sjd.fr"></div>
          <div><label class="field-label">Dispositif *</label><select class="select" id="ep-disp">${DISPOSITIFS.map((d) => `<option value="${d}" ${e.dispositif === d ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
          <div><label class="field-label">Unité / Secteur</label><input class="input" id="ep-unit" type="text" value="${esc(e.unit || '')}" placeholder="Ex. Unité 1, AJ…"></div>
          <div><label class="field-label">Équipe / Métier</label><input class="input" id="ep-team" type="text" value="${esc(e.team || '')}" placeholder="Ex. AS / AES Jour, IDE…"></div>
          <div><label class="field-label">Email cadre référent</label><input class="input" id="ep-cemail" type="email" value="${esc(e.cadreEmail || '')}" placeholder="cadre@fondation-sjd.fr"></div>
        </div>
        <div style="display:flex;gap:18px;flex-wrap:wrap;">
          <label style="display:flex;align-items:center;gap:7px;font-size:13px;font-weight:700;"><input type="checkbox" id="ep-active" ${e.active ? 'checked' : ''} style="accent-color:var(--emerald);width:17px;height:17px;"> Salarié actif</label>
          <label style="display:flex;align-items:center;gap:7px;font-size:13px;font-weight:700;"><input type="checkbox" id="ep-cadre" ${e.isCadre ? 'checked' : ''} style="accent-color:var(--teal);width:17px;height:17px;"> Membre équipe encadrante (Cadre)</label>
        </div>
        <div><label class="field-label">Notes RH</label><textarea class="textarea" id="ep-notes">${esc(e.notes || '')}</textarea></div>
      `,
      footHTML: `<button class="btn" type="button" id="m-cancel">Annuler</button><button class="btn btn-primary" type="button" id="m-save">Enregistrer</button>`,
      onOpen: (body, foot) => {
        foot.querySelector('#m-cancel').onclick = closeModal;
        foot.querySelector('#m-save').onclick = () => {
          const name = body.querySelector('#ep-name').value.trim();
          if (!name) { showToast('Le nom est obligatoire.'); return; }
          const obj = {
            id: empId || uid('emp'),
            name,
            email: body.querySelector('#ep-email').value.trim(),
            dispositif: body.querySelector('#ep-disp').value,
            unit: body.querySelector('#ep-unit').value.trim(),
            team: body.querySelector('#ep-team').value.trim(),
            cadreEmail: body.querySelector('#ep-cemail').value.trim(),
            active: body.querySelector('#ep-active').checked,
            isCadre: body.querySelector('#ep-cadre').checked,
            notes: body.querySelector('#ep-notes').value.trim()
          };
          if (empId) db.employees = db.employees.map((x) => x.id === empId ? obj : x);
          else db.employees.push(obj);
          saveDB();
          closeModal();
          renderActiveView();
          showToast(empId ? 'Fiche pro mise à jour.' : 'Professionnel ajouté !');
        };
      }
    });
  }

  function openEmployeeSheet(empId) {
    const e = getEmp(empId);
    if (!e) return;
    const enrs = db.enrollments.filter((x) => x.employeeId === empId).sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));
    const done = enrs.filter((x) => x.status === 'validee').length;
    const pct = enrs.length ? Math.round((done / enrs.length) * 100) : 0;

    openModal({
      title: `Fiche RH — ${e.name}`,
      wide: true,
      bodyHTML: `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;padding:10px 12px;border-radius:14px;background:var(--glass-subtle);border:1px solid var(--glass-border);">
          <div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:4px;">
              <span class="pill accent">${esc(e.dispositif)}</span>
              <span class="pill">${esc(e.team)}</span>
              <span class="pill">${esc(e.unit)}</span>
              ${!e.active ? '<span class="pill danger">Inactif</span>' : '<span class="pill emerald">Actif</span>'}
            </div>
            <div style="font-size:12.5px;color:var(--text-secondary);">✉️ ${esc(e.email || 'Email non renseigné')}${e.notes ? ` • ${esc(e.notes)}` : ''}</div>
          </div>
          <span class="pill teal" style="font-size:13px;padding:5px 12px;">${done}/${enrs.length} faite(s) (${pct}%)</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${enrs.length ? enrs.map((en) => {
            const tr = getTr(en.trainingId) || { title: 'Formation' };
            const st = STATUS_META[en.status] || STATUS_META.validee;
            return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:9px 11px;border-radius:12px;background:var(--glass-subtle);border:1px solid var(--glass-border);">
              <div><strong style="font-size:13px;">${esc(tr.title)}</strong><br><span style="font-size:11.8px;color:var(--text-muted);">${esc(displayDate(en))}${en.notes ? ` • ${esc(en.notes)}` : ''}</span></div>
              <div style="display:flex;align-items:center;gap:6px;">
                <span class="pill ${st.pill}">${st.icon} ${st.label}</span>
                <button class="btn btn-xs" type="button" data-sh-en="${en.id}">Décaler</button>
              </div>
            </div>`;
          }).join('') : '<div class="empty-state">Aucune formation enregistrée pour ce salarié.</div>'}
        </div>
      `,
      footHTML: `<button class="btn" type="button" id="sh-edit">Modifier la fiche</button><button class="btn btn-primary" type="button" id="sh-enroll">+ Inscrire à une formation</button>`,
      onOpen: (body, foot) => {
        body.querySelectorAll('[data-sh-en]').forEach((b) => b.onclick = () => openShiftModal(b.dataset.shEn));
        foot.querySelector('#sh-edit').onclick = () => openEmployeeModal(empId);
        foot.querySelector('#sh-enroll').onclick = () => openEnrollModal(null, empId);
      }
    });
  }

  function openArchiveModal(arcId) {
    const a = arcId ? db.archives.find((x) => x.id === arcId) : { title: '', type: 'Devis', trainingId: '', dispositif: filters.disp || 'MAS', year: 2026, organism: '', amount: '', status: 'En attente', date: new Date().toISOString().slice(0, 10), notes: '' };
    const trOpts = `<option value="">— Aucune formation précise —</option>` + db.trainings.map((t) => `<option value="${t.id}" ${a.trainingId === t.id ? 'selected' : ''}>${esc(t.title)}</option>`).join('');

    openModal({
      title: arcId ? 'Modifier le document archivé' : 'Archiver un devis ou programme',
      bodyHTML: `
        <div><label class="field-label">Titre du document *</label><input class="input" id="ar-title" type="text" value="${esc(a.title)}" placeholder="Ex. Devis AFGSU Groupe 2027"></div>
        <div class="form-grid">
          <div><label class="field-label">Type</label><select class="select" id="ar-type">${ARCHIVE_TYPES.map((ty) => `<option ${a.type === ty ? 'selected' : ''}>${ty}</option>`).join('')}</select></div>
          <div><label class="field-label">Formation liée</label><select class="select" id="ar-tr">${trOpts}</select></div>
          <div><label class="field-label">Dispositif</label><select class="select" id="ar-disp">${DISPOSITIFS.map((d) => `<option ${a.dispositif === d ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
          <div><label class="field-label">Année</label><input class="input" id="ar-year" type="number" value="${a.year || 2026}"></div>
          <div><label class="field-label">Organisme</label><input class="input" id="ar-org" type="text" value="${esc(a.organism || '')}"></div>
          <div><label class="field-label">Montant (€)</label><input class="input" id="ar-amt" type="number" step="10" value="${a.amount || ''}"></div>
          <div><label class="field-label">Statut</label><select class="select" id="ar-status">${['En attente','Validé','Archivé','Refusé'].map((s) => `<option ${a.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
          <div><label class="field-label">Pièce jointe (PDF, DOCX, XLSX, IMG)</label><input class="input" id="ar-file" type="file" style="padding:5px;"></div>
        </div>
        <div><label class="field-label">Notes</label><textarea class="textarea" id="ar-notes">${esc(a.notes || '')}</textarea></div>
      `,
      footHTML: `<button class="btn" type="button" id="m-cancel">Annuler</button><button class="btn btn-primary" type="button" id="m-save">Enregistrer dans les archives</button>`,
      onOpen: (body, foot) => {
        foot.querySelector('#m-cancel').onclick = closeModal;
        foot.querySelector('#m-save').onclick = async () => {
          const title = body.querySelector('#ar-title').value.trim();
          if (!title) { showToast('Le titre est obligatoire.'); return; }
          const id = arcId || uid('arc');
          const fileInput = body.querySelector('#ar-file');
          const file = fileInput.files && fileInput.files[0];
          let hasBlob = Boolean(a.hasBlob), fileName = a.fileName || '', fileSize = a.fileSize || 0, fileType = a.fileType || '';
          if (file) {
            const ok = await saveBlobFile(id, file);
            if (ok) { hasBlob = true; fileName = file.name; fileSize = file.size; fileType = file.type; }
            else showToast('Stockage fichier non disponible sur ce navigateur.');
          }
          const obj = {
            id, title,
            type: body.querySelector('#ar-type').value,
            trainingId: body.querySelector('#ar-tr').value,
            dispositif: body.querySelector('#ar-disp').value,
            year: parseInt(body.querySelector('#ar-year').value, 10) || 2026,
            organism: body.querySelector('#ar-org').value.trim(),
            amount: parseFloat(body.querySelector('#ar-amt').value) || 0,
            status: body.querySelector('#ar-status').value,
            date: a.date || new Date().toISOString().slice(0, 10),
            hasBlob, fileName, fileSize, fileType,
            notes: body.querySelector('#ar-notes').value.trim()
          };
          if (arcId) db.archives = db.archives.map((x) => x.id === arcId ? obj : x);
          else db.archives.unshift(obj);
          saveDB();
          populateFilterControls();
          closeModal();
          renderActiveView();
          showToast('Document archivé !');
        };
      }
    });
  }

  /* Email Notification Modals (Outlook mailto + Copy) */
  function openEmailModal({ title, to, subject, bodyText, onMarkSent }) {
    openModal({
      title,
      wide: true,
      bodyHTML: `
        <div><label class="field-label">Destinataire(s)</label><input class="input" id="em-to" type="text" value="${esc(to)}" placeholder="prenom.nom@fondation-sjd.fr"></div>
        <div><label class="field-label">Objet</label><input class="input" id="em-sub" type="text" value="${esc(subject)}"></div>
        <div><label class="field-label">Message</label><textarea class="textarea" id="em-body" style="min-height:190px;">${esc(bodyText)}</textarea></div>
      `,
      footHTML: `
        <button class="btn" type="button" id="em-copy">📋 Copier le message</button>
        <a class="btn btn-primary" id="em-mailto" href="#">✉️ Ouvrir dans Outlook</a>
      `,
      onOpen: (body, foot) => {
        const updateHref = () => {
          const toV = body.querySelector('#em-to').value.trim();
          const subV = body.querySelector('#em-sub').value;
          const bV = body.querySelector('#em-body').value;
          foot.querySelector('#em-mailto').href = `mailto:${encodeURIComponent(toV)}?subject=${encodeURIComponent(subV)}&body=${encodeURIComponent(bV)}`;
        };
        updateHref();
        ['#em-to','#em-sub','#em-body'].forEach((s) => body.querySelector(s).addEventListener('input', updateHref));
        foot.querySelector('#em-copy').onclick = () => {
          const txt = `Objet : ${body.querySelector('#em-sub').value}\n\n${body.querySelector('#em-body').value}`;
          navigator.clipboard?.writeText(txt).then(() => showToast('Message copié !')).catch(() => showToast('Sélectionnez le texte pour copier.'));
        };
        foot.querySelector('#em-mailto').onclick = () => {
          if (onMarkSent) onMarkSent();
          showToast('Ouverture d’Outlook + notification enregistrée.');
        };
      }
    });
  }

  function openProNotifyModal(enrId) {
    const en = db.enrollments.find((x) => x.id === enrId);
    if (!en) return;
    const emp = getEmp(en.employeeId) || {};
    const tr = getTr(en.trainingId) || {};
    const msg = [
      `Bonjour ${emp.name || ''},`,
      '',
      `Nous vous confirmons votre inscription à la formation suivante :`,
      `• Formation : ${tr.title || ''}`,
      `• Organisme : ${tr.organism || 'À préciser'}`,
      `• Dates : ${displayDate(en)}`,
      `• Durée : ${tr.durationHours || 0}h`,
      en.location ? `• Lieu : ${en.location}` : '',
      en.notes ? `• Informations complémentaires : ${en.notes}` : '',
      '',
      `Merci de nous prévenir au plus tôt en cas d’empêchement.`,
      `Cordialement,`,
      `Service RH — Fondation Saint Jean de Dieu`
    ].filter(Boolean).join('\n');

    openEmailModal({
      title: `Notifier le pro — ${emp.name || ''}`,
      to: emp.email || '',
      subject: `Convocation formation : ${tr.title || ''} (${displayDate(en)})`,
      bodyText: msg,
      onMarkSent: () => { en.notifiedProAt = new Date().toISOString(); saveDB(); renderActiveView(); }
    });
  }

  function openBatchProNotifyModal(enrs) {
    const target = enrs.filter((e) => e.status === 'a_venir' || e.status === 'decalee');
    const list = target.length ? target : enrs.slice(0, 20);
    const emails = [...new Set(list.map((en) => (getEmp(en.employeeId) || {}).email).filter(Boolean))].join('; ');
    const lines = list.slice(0, 25).map((en) => {
      const emp = getEmp(en.employeeId) || {};
      const tr = getTr(en.trainingId) || {};
      return `• ${emp.name} — ${tr.title} (${displayDate(en)})`;
    });
    openEmailModal({
      title: `Notifier les pros (${list.length} inscription(s))`,
      to: emails,
      subject: `Rappel planning formations — ${filters.disp || 'Fondation SJD'}`,
      bodyText: `Bonjour à toutes et à tous,\n\nVoici un rappel des formations concernées :\n${lines.join('\n')}\n\nCordialement,\nService RH`,
      onMarkSent: () => {
        const now = new Date().toISOString();
        list.forEach((en) => { en.notifiedProAt = now; });
        saveDB();
        renderActiveView();
      }
    });
  }

  function openCadreNotifyModal(singleEnrId = null, customList = null) {
    const list = singleEnrId
      ? db.enrollments.filter((x) => x.id === singleEnrId)
      : (customList || getFilteredEnrollments().filter((e) => e.status === 'a_venir' || e.status === 'decalee'));
    const used = list.length ? list : getFilteredEnrollments().slice(0, 20);
    const cadreList = getCadreRecipientList();
    if (singleEnrId) {
      const emp = getEmp(used[0].employeeId) || {};
      if (emp.cadreEmail && !cadreList.includes(emp.cadreEmail)) cadreList.unshift(emp.cadreEmail);
    }
    const grouped = {};
    used.forEach((en) => {
      const emp = getEmp(en.employeeId) || {};
      const tr = getTr(en.trainingId) || {};
      const key = `${en.dispositif} — ${emp.unit || emp.team || 'Équipe'}`;
      grouped[key] = grouped[key] || [];
      grouped[key].push(`  • ${emp.name} → ${tr.title} (${displayDate(en)}) [${STATUS_META[en.status]?.label || ''}]`);
    });
    const bodyText = [
      'Bonjour,',
      '',
      'Veuillez trouver ci-dessous le récapitulatif des professionnels en départ / programmés en formation :',
      '',
      ...Object.entries(grouped).map(([k, rows]) => `${k}\n${rows.join('\n')}`),
      '',
      'Merci d’en tenir compte dans les plannings et relèves.',
      'Cordialement,',
      'Service RH — Fondation Saint Jean de Dieu'
    ].join('\n');

    openEmailModal({
      title: 'Notifier les cadres — Départs en formation',
      to: cadreList.join('; '),
      subject: `Information cadres : départs en formation (${filters.disp || 'MAS / Multi-dispositifs'})`,
      bodyText,
      onMarkSent: () => {
        const now = new Date().toISOString();
        used.forEach((en) => { en.notifiedCadreAt = now; });
        saveDB();
        renderActiveView();
      }
    });
  }

  /* Quick enroll buttons */
  document.getElementById('btn-quick-enroll').onclick = () => openEnrollModal();
  document.getElementById('btn-quick-enroll-mob').onclick = () => openEnrollModal();

  /* Initial Render */
  updateSidebarCounts();
  populateFilterControls();
  renderDashboard();
})();
