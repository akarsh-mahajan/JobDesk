// Job Desk front-end. Plain JavaScript, no build step.
const $app = document.getElementById('app');
const $toast = document.getElementById('toast');
const DAY = 86400000;

const S = {
  me: null, jobs: [], settings: {}, lastRun: null, hunterConfigured: false, hunter: null, saveError: null,
  view: 'today', day: 'all', q: '', menu: null,
  login: { step: 'email', email: '', setup: [], emailReady: true }
};

const VIEWS = [
  { key: 'today', label: 'Today' },
  { key: 'all', label: 'Last 10 days' },
  { key: 'starred', label: 'Starred' },
  { key: 'emailed', label: 'Email sent', group: 'Pipeline' },
  { key: 'applied', label: 'Applied' },
  { key: 'process', label: 'In process' },
  { key: 'closed', label: 'Closed' },
  { key: 'trash', label: 'Removed', group: ' ' }
];
const HEAD = {
  today: ['Today', 'New roles from today. Star, mark, or remove each one.'],
  all: ['Last {N} days', 'Untriaged roles clear automatically {N} days after they arrive. Starred, emailed, applied and in-process roles stay.'],
  starred: ['Starred', 'Your shortlist. Starred roles never auto-clear.'],
  emailed: ['Email sent', 'Roles where you have emailed the recruiter or hiring manager.'],
  applied: ['Applied', 'Applied and waiting to hear back.'],
  process: ['In process', 'Assessments, interviews and offers, soonest first.'],
  closed: ['Closed', 'Rejections and roles you withdrew from. Kept as history until you remove them.'],
  trash: ['Removed', 'Deleted for good {T} hours after you remove them. Restore anything removed by mistake.']
};
const STAGE = {
  oa: { label: 'Online assessment', cls: 'oa', group: 'Online assessments', order: 2 },
  interview: { label: 'Interview', cls: 'interview', group: 'Interviews', order: 1 },
  offer: { label: 'Offer', cls: 'offer', group: 'Offers', order: 0 }
};

// ---------------- helpers ----------------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const canEdit = () => S.me && S.me.role !== 'view';
const isOwner = () => S.me && S.me.role === 'owner';
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const dayIdx = (j) => Math.round((startOfDay(Date.now()) - startOfDay(j.createdAt)) / DAY);
const fmt = (t, o) => new Date(t).toLocaleString('en-IN', o);
const fmtDay = (t) => fmt(t, { weekday: 'short', day: 'numeric', month: 'short' });
const fmtTime = (t) => fmt(t, { hour: 'numeric', minute: '2-digit' });
const fmtFull = (t) => `${fmtDay(t)}, ${fmtTime(t)}`;
function dayLabel(i) {
  const t = startOfDay(Date.now()) - i * DAY;
  if (i === 0) return `Today · ${fmtDay(t)}`;
  if (i === 1) return `Yesterday · ${fmtDay(t)}`;
  return fmtDay(t);
}
function stageDateText(v) {
  if (!v) return '';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return fmtFull(new Date(v).getTime());
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return fmtDay(new Date(v + 'T00:00').getTime());
  return v;
}
function stageDateSort(v) {
  if (!v) return Infinity;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : Infinity - 1;
}
const VERIFY_LABEL = { valid: 'Verified', invalid: 'Invalid', accept_all: 'Catch-all', webmail: 'Webmail', disposable: 'Disposable', unknown: 'Unconfirmed' };
const isChecked = (c) => c.emailSource === 'hunter' || c.verify === 'valid';
const needsCheck = (c) => !isChecked(c) && (c.email || (c.name || '').includes(' '));
function emailBadge(c) {
  if (!c.email) return '';
  if (c.verify === 'valid') return '<span class="badge b-ok">Verified</span>';
  if (c.verify === 'invalid') return '<span class="badge b-bad">Invalid</span>';
  if (c.emailSource === 'guessed') return '<span class="badge b-bad">Guessed</span>';
  if (c.verify) return `<span class="badge b-manual">${esc(VERIFY_LABEL[c.verify] || c.verify)}</span>`;
  if (c.emailSource === 'hunter') return '<span class="badge b-ok">Hunter</span>';
  if (c.emailSource === 'manual') return '<span class="badge b-manual">Added by you</span>';
  return '<span class="badge b-manual">Unchecked</span>';
}
const liIcon = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM3 9.75h4V21H3zM9.5 9.75h3.8v1.6h.06c.53-1 1.83-2.06 3.77-2.06 4.03 0 4.77 2.65 4.77 6.1V21h-4v-5c0-1.2-.02-2.73-1.66-2.73-1.67 0-1.92 1.3-1.92 2.64V21h-4z"/></svg>';
function liLink(c, withText) {
  return c.linkedin ? `<a href="${esc(c.linkedin)}" target="_blank" rel="noopener noreferrer" class="li" aria-label="${esc((c.name || 'Contact') + ' on LinkedIn')}">${liIcon}${withText ? ' LinkedIn' : ''}</a>` : '';
}
const isKept = (j) => j.starred || j.sourceType === 'manual' || j.status !== 'new';
const icon = {
  star: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>',
  mail: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 6h16v12H4z"/><path d="M4 7l8 6 8-6"/></svg>',
  down: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M7 10l5 5 5-5"/></svg>',
  trash: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg>',
  cal: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 6h16v14H4z"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>',
  plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  x: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'
};

let toastTimer;
function toast(msg, actionLabel, action) {
  clearTimeout(toastTimer);
  $toast.innerHTML = `<span>${esc(msg)}</span>${actionLabel ? `<button type="button">${esc(actionLabel)}</button>` : ''}`;
  $toast.hidden = false;
  if (actionLabel) $toast.querySelector('button').onclick = () => { $toast.hidden = true; action(); };
  toastTimer = setTimeout(() => { $toast.hidden = true; }, actionLabel ? 7000 : 3500);
}

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'jobdesk' },
    body: body ? JSON.stringify(body) : undefined
  });
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (res.status === 401 && !url.startsWith('/api/auth')) { S.me = null; renderLogin(); }
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status, data });
  return data;
}

function replaceJob(job) {
  const i = S.jobs.findIndex((x) => x.id === job.id);
  if (i >= 0) S.jobs[i] = job; else S.jobs.unshift(job);
}

async function patch(id, body, opts = {}) {
  try {
    const { job } = await api('PATCH', `/api/jobs/${id}`, body);
    replaceJob(job);
    S.menu = null;
    rerender();
    if (opts.toast) opts.toast(job);
    return job;
  } catch (e) { toast(e.message); }
}

// ---------------- data ----------------
async function loadState() {
  const d = await api('GET', '/api/state');
  S.me = d.me; S.jobs = d.jobs; S.settings = d.settings; S.lastRun = d.lastRun;
  S.hunterConfigured = d.hunterConfigured; S.saveError = d.saveError;
  if (S.hunterConfigured && !S.hunter) loadHunter();
}
async function loadHunter(force) {
  try { S.hunter = await api('GET', '/api/hunter/account' + (force ? '?force=1' : '')); updateHunterPill(); } catch { /* ignore */ }
}
function hunterText() {
  const h = S.hunter;
  if (!S.hunterConfigured) return '';
  if (!h) return 'Hunter: …';
  if (h.error) return 'Hunter: unavailable';
  if (h.available != null && h.used != null) return `Hunter: ${Math.max(h.available - h.used, 0)} / ${h.available} credits left`;
  return 'Hunter: connected';
}
function updateHunterPill() {
  document.querySelectorAll('[data-hunter-pill]').forEach((el) => { el.textContent = hunterText(); });
}

// ---------------- routing ----------------
function route() {
  if (!S.me) return renderLogin();
  const h = location.hash.replace(/^#\/?/, '');
  const [a, b] = h.split('/');
  if (a === 'job' && b) return renderJob(b);
  if (a === 'settings') return renderSettings();
  if (a === 'v' && VIEWS.some((v) => v.key === b)) { if (S.view !== b) { S.view = b; S.day = 'all'; } }
  return renderBoard();
}
function rerender() {
  const h = location.hash;
  if (h.startsWith('#/job/')) return renderJob(h.split('/')[2], true);
  if (h.startsWith('#/settings')) return;
  if (document.getElementById('list')) return renderList();
  route();
}
window.addEventListener('hashchange', () => { S.menu = null; route(); window.scrollTo(0, 0); });

// ---------------- login ----------------
function renderLogin() {
  const L = S.login;
  const setup = L.setup.length ? `<div class="banner"><b>Setup not finished:</b> ${L.setup.map(esc).join(' · ')}. See the README.</div>` : '';
  const emailWarn = !L.emailReady ? '<div class="banner">Login emails are not set up yet (EmailJS settings are missing). See the README.</div>' : '';
  $app.innerHTML = `<div class="login-wrap"><div class="login">
    <div class="brand" style="padding:0"><span class="logo">J</span>Job Desk</div>
    ${setup}${emailWarn}
    ${L.step === 'email' ? `
      <form id="f-email" style="display:flex;flex-direction:column;gap:16px">
        <div><h1>Sign in</h1><p class="muted" style="margin:4px 0 0">We’ll email you a 6-digit code.</p></div>
        <div class="field"><label for="l-email">Email</label><input id="l-email" class="input" type="email" autocomplete="email" required value="${esc(L.email)}" style="height:44px"></div>
        <div class="err" id="l-err"></div>
        <button class="btn primary" style="height:44px">Send code</button>
      </form>` : `
      <form id="f-code" style="display:flex;flex-direction:column;gap:16px">
        <div><h1>Check your email</h1><p class="muted" style="margin:4px 0 0">If ${esc(L.email)} is allowed, a code is on its way. It works for 10 minutes.</p></div>
        <div class="field"><label for="l-code">6-digit code</label><input id="l-code" class="input code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required></div>
        <div class="err" id="l-err"></div>
        <button class="btn primary" style="height:44px">Sign in</button>
        <div class="row" style="justify-content:space-between"><button type="button" class="linkbtn" data-act="login-back">Use a different email</button><button type="button" class="linkbtn" data-act="login-resend">Send a new code</button></div>
      </form>`}
  </div></div>`;
  const f1 = document.getElementById('f-email');
  if (f1) {
    document.getElementById('l-email').focus();
    f1.onsubmit = async (e) => {
      e.preventDefault();
      const btn = f1.querySelector('button'); btn.disabled = true;
      L.email = document.getElementById('l-email').value.trim();
      try { await api('POST', '/api/auth/request-code', { email: L.email }); L.step = 'code'; renderLogin(); }
      catch (err) { document.getElementById('l-err').textContent = err.message; btn.disabled = false; }
    };
  }
  const f2 = document.getElementById('f-code');
  if (f2) {
    document.getElementById('l-code').focus();
    f2.onsubmit = async (e) => {
      e.preventDefault();
      const btn = f2.querySelector('button'); btn.disabled = true;
      try {
        await api('POST', '/api/auth/verify', { email: L.email, code: document.getElementById('l-code').value });
        L.step = 'email';
        await loadState();
        route();
      } catch (err) { document.getElementById('l-err').textContent = err.message; btn.disabled = false; }
    };
  }
}

// ---------------- board ----------------
const TESTS = {
  today: (j) => j.status !== 'trash' && dayIdx(j) === 0,
  all: (j) => j.status !== 'trash',
  starred: (j) => j.status !== 'trash' && j.starred,
  emailed: (j) => j.status === 'emailed',
  applied: (j) => j.status === 'applied',
  process: (j) => j.status === 'process',
  closed: (j) => j.status === 'closed',
  trash: (j) => j.status === 'trash'
};

function sidebar(active) {
  return `<nav class="side" aria-label="Main">
    <a class="brand" href="#/v/today"><span class="logo">J</span>Job Desk</a>
    <div class="nav" id="nav">${navItems(active)}</div>
    <div class="nav">
      ${isOwner() ? `<a class="nav-i ${active === 'settings' ? 'on' : ''}" href="#/settings">Settings</a>` : ''}
      <button class="nav-i signout" data-act="logout"><span>Sign out</span><span class="n">${esc(S.me.email)}</span></button>
    </div>
    <div class="side-box">
      <b>Housekeeping</b>
      <span>Untriaged roles clear ${S.settings.autoClearDays} days after they arrive.</span>
      <span>Removed roles are deleted after ${S.settings.trashHours} hours.</span>
      <span>Starred, emailed, applied, in-process and your own added roles are kept.</span>
    </div>
  </nav>`;
}
function navItems(active) {
  return VIEWS.map((v) => {
    const label = v.key === 'all' ? `Last ${S.settings.autoClearDays} days` : v.label;
    return `${v.group ? `<span class="nav-h">${esc(v.group.trim())}</span>` : ''}<a class="nav-i ${active === v.key ? 'on' : ''}" href="#/v/${v.key}"><span>${esc(label)}</span><span class="n">${S.jobs.filter(TESTS[v.key]).length}</span></a>`;
  }).join('');
}

function renderBoard() {
  const [h1, sub] = HEAD[S.view];
  const N = S.settings.autoClearDays, T = S.settings.trashHours;
  const run = S.lastRun;
  $app.innerHTML = `<div class="shell">${sidebar(S.view)}
  <main class="main">
    <div class="head">
      <div><h1>${esc(h1.replace('{N}', N))}</h1><p>${esc(sub.replace(/\{N\}/g, N).replace('{T}', T))}</p></div>
      <div class="row">
        <label for="q" class="sr">Search</label>
        <input id="q" class="input search" type="search" placeholder="Search company, role, person" value="${esc(S.q)}">
        ${S.hunterConfigured ? `<span class="btn" style="cursor:default" data-hunter-pill>${esc(hunterText())}</span>` : ''}
        ${canEdit() ? `<button class="btn" data-act="open-import">Import JSON</button><button class="btn primary" data-act="open-add">${icon.plus}Add job</button>` : ''}
      </div>
    </div>
    <div class="small muted">${run ? `Last push: ${esc(fmtFull(run.at))} · ${run.received ?? 0} received · ${run.added ?? 0} new · ${run.duplicates ?? 0} duplicates skipped` : 'No jobs pushed yet. Set up the daily push in Settings, or add and import jobs yourself.'}</div>
    ${S.saveError ? `<div class="banner">Saving to storage failed: ${esc(S.saveError)}. Your changes are kept in memory and will be retried.</div>` : ''}
    <div id="chips"></div>
    <div id="list" style="display:flex;flex-direction:column;gap:18px"></div>
  </main></div>`;
  const q = document.getElementById('q');
  q.oninput = () => { S.q = q.value; renderList(); };
  renderList();
}

function searchMatch(j) {
  if (!S.q.trim()) return true;
  const hay = [j.title, j.company, j.location, j.notes, j.source, ...(j.contacts || []).flatMap((c) => [c.name, c.email, c.role])].join(' ').toLowerCase();
  return S.q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

function renderList() {
  const nav = document.getElementById('nav');
  if (nav) nav.innerHTML = navItems(S.view);
  const inView = S.jobs.filter(TESTS[S.view]).filter(searchMatch);
  const byStage = S.view === 'process';
  const showChips = S.view !== 'today' && !byStage;
  const N = S.settings.autoClearDays;

  const chipsEl = document.getElementById('chips');
  if (showChips) {
    const counts = new Map();
    let older = 0;
    for (const j of inView) { const d = dayIdx(j); if (d < N) counts.set(d, (counts.get(d) || 0) + 1); else older++; }
    const chips = [['all', 'All days', inView.length]];
    for (let i = 0; i < N; i++) chips.push([i, i === 0 ? 'Today' : i === 1 ? 'Yesterday' : fmtDay(startOfDay(Date.now()) - i * DAY), counts.get(i) || 0]);
    if (older) chips.push(['older', 'Older', older]);
    chipsEl.innerHTML = `<div class="chips" role="group" aria-label="Filter by day">${chips.map(([k, l, n]) =>
      `<button class="chip ${S.day === k ? 'on' : ''} ${n ? '' : 'empty'}" data-act="day" data-day="${k}" aria-pressed="${S.day === k}">${esc(l)}<span class="n">${n}</span></button>`).join('')}</div>`;
  } else chipsEl.innerHTML = '';

  let shown = inView;
  if (showChips && S.day !== 'all') shown = inView.filter((j) => (S.day === 'older' ? dayIdx(j) >= N : dayIdx(j) === Number(S.day)));

  const groups = [];
  if (byStage) {
    shown = [...shown].sort((a, b) => (STAGE[a.stage]?.order ?? 9) - (STAGE[b.stage]?.order ?? 9) || stageDateSort(a.stageDate) - stageDateSort(b.stageDate));
    for (const j of shown) {
      const label = STAGE[j.stage]?.group || 'Other';
      let g = groups[groups.length - 1];
      if (!g || g.label !== label) { g = { label, jobs: [] }; groups.push(g); }
      g.jobs.push(j);
    }
  } else {
    shown = [...shown].sort((a, b) => b.createdAt - a.createdAt);
    for (const j of shown) {
      const d = dayIdx(j);
      const label = d < N ? dayLabel(d) : 'Older';
      let g = groups[groups.length - 1];
      if (!g || g.label !== label) { g = { label, jobs: [] }; groups.push(g); }
      g.jobs.push(j);
    }
  }
  const list = document.getElementById('list');
  list.innerHTML = groups.length
    ? groups.map((g) => `<section style="display:flex;flex-direction:column;gap:10px"><h2 class="group-h">${esc(g.label)}</h2>${g.jobs.map(card).join('')}</section>`).join('')
    : `<div class="empty-state">${S.q ? 'Nothing matches your search.' : 'Nothing here right now.'}</div>`;
}

function statusButton(j) {
  let label = 'Mark applied', cls = '';
  if (j.status === 'applied') { label = `Applied · ${j.via || ''}`; cls = 'st-applied'; }
  if (j.status === 'process') { label = stageLabel(j); cls = 'st-' + (STAGE[j.stage]?.cls || 'oa'); }
  if (j.status === 'closed') { label = j.outcome || 'Closed'; cls = 'st-closed'; }
  return `<button class="btn ${cls}" data-act="menu" data-id="${j.id}" aria-haspopup="menu" aria-expanded="${S.menu === j.id}" style="font-weight:500">${esc(label)}${icon.down}</button>`;
}
function stageLabel(j) {
  if (j.stage === 'interview') return `Interview · Round ${j.round || 1}`;
  return STAGE[j.stage]?.label || 'In process';
}
function statusMenu(j) {
  const next = (j.stage === 'interview' ? (j.round || 0) : 0) + 1;
  return `<div class="menu" role="menu">
    <span class="mh">Applied</span>
    <button role="menuitem" data-act="set" data-id="${j.id}" data-a="applied" data-via="Recruiter">Via recruiter</button>
    <button role="menuitem" data-act="set" data-id="${j.id}" data-a="applied" data-via="Referral">Via referral</button>
    <button role="menuitem" data-act="set" data-id="${j.id}" data-a="applied" data-via="Direct">Direct apply</button>
    <span class="mh sep">Hiring process</span>
    <button role="menuitem" data-act="set" data-id="${j.id}" data-a="oa">Online assessment</button>
    <button role="menuitem" data-act="set" data-id="${j.id}" data-a="interview">Interview · Round ${next}</button>
    <button role="menuitem" data-act="set" data-id="${j.id}" data-a="offer">Offer</button>
    <span class="mh sep">Closed</span>
    <button role="menuitem" data-act="set" data-id="${j.id}" data-a="rejected">Rejected</button>
    <button role="menuitem" data-act="set" data-id="${j.id}" data-a="withdrew">I withdrew</button>
    ${['applied', 'process', 'closed'].includes(j.status) ? `<button role="menuitem" class="danger sep" data-act="set" data-id="${j.id}" data-a="reset">Reset to not applied</button>` : ''}
  </div>`;
}
function badges(j) {
  const b = [];
  if (j.starred) b.push('<span class="badge b-star">Starred</span>');
  if (j.status === 'emailed') b.push('<span class="badge b-mail">Email sent</span>');
  if (j.via && ['applied', 'process', 'closed'].includes(j.status)) b.push(`<span class="badge b-ok">Applied · ${esc(j.via)}</span>`);
  if (j.status === 'process') b.push(`<span class="badge b-${j.stage === 'offer' ? 'offer' : j.stage === 'interview' ? 'iv' : 'oa'}">${esc(stageLabel(j))}</span>`);
  if (j.status === 'closed') b.push(`<span class="badge b-closed">${esc(j.outcome || 'Closed')}</span>`);
  if (j.sourceType === 'manual') b.push('<span class="badge b-manual">Added by you</span>');
  return b.join('');
}
function expiry(j) {
  const s = S.settings;
  if (j.status === 'trash') {
    const h = Math.max(0, Math.ceil((s.trashHours * 3600000 - (Date.now() - j.trashedAt)) / 3600000));
    return `<span class="expiry ${h < 12 ? 'warn' : ''}">Deletes in ${h}h</span>`;
  }
  if (isKept(j)) return `<span class="expiry">${j.sourceType === 'manual' ? 'Added by you · kept' : 'Kept · won’t auto-clear'}</span>`;
  const d = Math.ceil((s.autoClearDays * DAY - (Date.now() - j.createdAt)) / DAY);
  const txt = d <= 0 ? 'Auto-clears soon' : d === 1 ? 'Auto-clears within a day' : `Auto-clears in ${d} days`;
  return `<span class="expiry ${d <= 2 ? 'warn' : ''}">${txt}</span>`;
}
function card(j) {
  const d = dayIdx(j);
  const posted = j.sourceType === 'manual' ? `added ${d === 0 ? 'today' : d + 'd ago'}` : `found ${d === 0 ? 'today' : d + 'd ago'}`;
  const meta = [j.company, j.location, j.source, posted].filter(Boolean).map(esc).join(' · ');
  const when = j.status === 'process'
    ? `<div class="when">${icon.cal}${j.stageDate ? esc(stageDateText(j.stageDate)) : '<span class="muted" style="font-weight:400">No date yet · add it in the job</span>'}</div>` : '';
  const contacts = (j.contacts || []).slice(0, 3).map((c) => `<div class="contact">
      ${c.name ? `<b style="font-weight:600">${esc(c.name)}</b>` : ''}${liLink(c)}${c.role ? `<span class="muted">${esc(c.role)}</span>` : ''}
      ${c.email ? `<span class="mono">${esc(c.email)}</span>${emailBadge(c)}` : '<span class="small muted">no email yet</span>'}${c.confidence != null && isChecked(c) ? `<span class="conf">${esc(c.confidence)}%</span>` : ''}</div>`).join('');
  const more = (j.contacts || []).length > 3 ? `<span class="small muted" style="align-self:center">+${j.contacts.length - 3} more</span>` : '';
  let actions = '';
  if (canEdit()) {
    actions = j.status === 'trash'
      ? `<div class="actions"><button class="btn" data-act="restore" data-id="${j.id}">Restore</button><button class="btn red" data-act="purge" data-id="${j.id}">Delete now</button></div>`
      : `<div class="actions">
          <button class="btn icon ${j.starred ? 'on-star' : ''}" data-act="star" data-id="${j.id}" aria-label="${j.starred ? 'Unstar' : 'Star'}" aria-pressed="${!!j.starred}">${icon.star}</button>
          <a class="btn" href="#/job/${j.id}">Open</a>
          ${S.hunterConfigured && (j.contacts || []).some(needsCheck) ? `<button class="btn" data-act="find-emails" data-id="${j.id}">Find emails · ${(j.contacts || []).filter(needsCheck).length}</button>` : ''}
          ${['new', 'emailed'].includes(j.status) ? `<button class="btn ${j.status === 'emailed' ? 'on-mail' : ''}" data-act="emailed" data-id="${j.id}" aria-pressed="${j.status === 'emailed'}">${icon.mail}Email sent</button>` : ''}
          ${statusButton(j)}
          <button class="btn icon" data-act="remove" data-id="${j.id}" aria-label="Remove">${icon.trash}</button>
          ${S.menu === j.id ? statusMenu(j) : ''}
        </div>`;
  } else {
    actions = `<div class="actions"><a class="btn" href="#/job/${j.id}">Open</a></div>`;
  }
  return `<article class="card ${j.status === 'trash' || j.status === 'closed' ? 'dim' : ''}">
    <div class="card-l">
      <div class="title-row"><a class="title" href="#/job/${j.id}">${esc(j.title)}</a>${badges(j)}</div>
      <div class="meta">${meta}</div>
      ${when}
      ${contacts || more ? `<div class="contacts">${contacts}${more}</div>` : ''}
    </div>
    <div class="card-r">${expiry(j)}${actions}</div>
  </article>`;
}

// ---------------- actions ----------------
const SECTION_FOR = { applied: 'applied', oa: 'process', interview: 'process', offer: 'process', rejected: 'closed', withdrew: 'closed' };
const SECTION_NAME = { applied: 'Applied', process: 'In process', closed: 'Closed' };

async function setStatus(id, a, via) {
  const body = { action: a };
  if (via) body.via = via;
  await patch(id, body, {
    toast: (job) => {
      const sec = SECTION_FOR[a];
      if (!sec || S.view === sec) return;
      if (sec === 'process') toast(`Moved to In process · ${stageLabel(job)}`, 'Add date', () => { location.hash = `#/job/${id}`; });
      else toast(`Moved to ${SECTION_NAME[sec]}`, 'Show', () => { location.hash = `#/v/${sec}`; });
    }
  });
}

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) {
    if (S.menu && !e.target.closest('.menu')) { S.menu = null; rerender(); }
    return;
  }
  const act = el.dataset.act;
  const id = el.dataset.id;
  switch (act) {
    case 'day': S.day = el.dataset.day === 'all' || el.dataset.day === 'older' ? el.dataset.day : Number(el.dataset.day); renderList(); break;
    case 'menu': S.menu = S.menu === id ? null : id; rerender(); break;
    case 'set': await setStatus(id, el.dataset.a, el.dataset.via); break;
    case 'star': { const j = S.jobs.find((x) => x.id === id); await patch(id, { starred: !j.starred }); break; }
    case 'emailed': { const j = S.jobs.find((x) => x.id === id); await patch(id, { action: j.status === 'emailed' ? 'unemailed' : 'emailed' }); break; }
    case 'remove': await patch(id, { action: 'remove' }, { toast: () => toast('Removed', 'Undo', () => patch(id, { action: 'restore' })) }); if (location.hash.startsWith('#/job/')) location.hash = `#/v/${S.view}`; break;
    case 'restore': await patch(id, { action: 'restore' }, { toast: () => toast('Restored') }); break;
    case 'purge':
      if (!confirm('Delete this job for good?')) break;
      try { await api('DELETE', `/api/jobs/${id}`); S.jobs = S.jobs.filter((x) => x.id !== id); rerender(); toast('Deleted'); } catch (err) { toast(err.message); }
      break;
    case 'find-emails': {
      const j = S.jobs.find((x) => x.id === id);
      const n = (j.contacts || []).filter(needsCheck).length;
      if (!confirm(`Find ${n} email${n > 1 ? 's' : ''} for ${j.title} at ${j.company} with Hunter? Uses up to about ${n} credit${n > 1 ? 's' : ''}.`)) break;
      el.disabled = true; el.textContent = 'Finding…';
      try {
        const r = await api('POST', `/api/jobs/${id}/hunter/check-all`);
        replaceJob(r.job); rerender(); loadHunter(true);
        const c = r.counts; const parts = [];
        if (c.found) parts.push(`${c.found} found`); if (c.replaced) parts.push(`${c.replaced} corrected`);
        if (c.confirmed) parts.push(`${c.confirmed} confirmed`); if (c.verified) parts.push(`${c.verified} checked`);
        if (c.not_found) parts.push(`${c.not_found} not found`);
        toast(`${j.company}: ${parts.join(' · ') || 'nothing to find'}${c.stopped ? ` · stopped: ${c.stopped}` : ''}`);
      } catch (err) { toast(err.message); rerender(); }
      break;
    }
    case 'open-add': openAddDialog(); break;
    case 'open-import': openImportDialog(); break;
    case 'close-dialog': closeDialog(); break;
    case 'logout':
      try { await api('POST', '/api/auth/logout'); } catch { /* ignore */ }
      S.me = null; S.login.step = 'email'; location.hash = ''; renderLogin(); break;
    case 'login-back': S.login.step = 'email'; renderLogin(); break;
    case 'login-resend':
      try { await api('POST', '/api/auth/request-code', { email: S.login.email }); toast('A new code is on its way.'); } catch (err) { toast(err.message); }
      break;
    case 'copy':
      try { await navigator.clipboard.writeText(el.dataset.text || document.getElementById(el.dataset.target)?.textContent || ''); toast('Copied'); } catch { toast('Could not copy'); }
      break;
    default: break;
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (document.querySelector('.overlay')) closeDialog();
    else if (S.menu) { S.menu = null; rerender(); }
  }
});

// ---------------- dialogs ----------------
function openDialog(html) {
  closeDialog();
  const wrap = document.createElement('div');
  wrap.className = 'overlay';
  wrap.innerHTML = `<div class="dialog" role="dialog" aria-modal="true">${html}</div>`;
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) closeDialog(); });
  document.body.appendChild(wrap);
  const first = wrap.querySelector('input, textarea, select');
  if (first) first.focus();
  return wrap;
}
function closeDialog() { document.querySelectorAll('.overlay').forEach((o) => o.remove()); }

function openAddDialog() {
  const w = openDialog(`
    <div class="dialog-head"><div><h2 id="add-h">Add a job</h2><p class="muted small" style="margin:4px 0 0">For roles you found yourself. They’re kept until you remove them.</p></div>
      <button class="btn icon" data-act="close-dialog" aria-label="Close" style="border:0;background:#F2F2EF">${icon.x}</button></div>
    <form id="f-add" style="display:flex;flex-direction:column;gap:14px">
      <div class="field"><label for="a-url">Job link</label>
        <div class="row"><input id="a-url" class="input grow" type="url" placeholder="https://…"><button type="button" class="btn" id="a-fill">Fill from link</button></div>
        <span class="small muted" id="a-fillmsg">Reads the role and company from most careers pages. LinkedIn often hides them, so type them below.</span></div>
      <div class="grid2">
        <div class="field"><label for="a-title">Role *</label><input id="a-title" class="input" required placeholder="e.g. Backend Engineer"></div>
        <div class="field"><label for="a-co">Company *</label><input id="a-co" class="input" required placeholder="e.g. Acme"></div>
        <div class="field"><label for="a-loc">Location</label><input id="a-loc" class="input" placeholder="e.g. Bengaluru · Hybrid"></div>
        <div class="field"><label for="a-src">Where you found it</label><select id="a-src" class="select"><option>LinkedIn</option><option>Naukri</option><option>Company website</option><option>Friend / referral</option><option>Wellfound</option><option>Instahyre</option><option>Other</option></select></div>
      </div>
      <div class="field"><label for="a-st">Where are you with it?</label>
        <select id="a-st" class="select">
          <option value="recruiter">Applied via recruiter</option><option value="referral">Applied via referral</option><option value="direct">Applied directly</option>
          <option value="oa">Online assessment</option><option value="interview">Interviewing</option><option value="saved">Not applied yet (save to Starred)</option>
        </select></div>
      <div class="field" id="a-datewrap" hidden><label for="a-date">Date of the assessment or interview</label><input id="a-date" class="input" type="datetime-local"></div>
      <div class="field"><span class="label">Contact (optional)</span>
        <div class="row"><label for="a-cn" class="sr">Contact name</label><input id="a-cn" class="input grow" placeholder="Name"><label for="a-ce" class="sr">Contact email</label><input id="a-ce" class="input grow" type="email" placeholder="Email"></div></div>
      <div class="field"><label for="a-notes">Notes</label><textarea id="a-notes" class="textarea" rows="2" placeholder="e.g. Referred by Rahul, applied with resume v3"></textarea></div>
      <div class="err" id="a-err"></div>
      <div class="row" style="justify-content:flex-end"><button type="button" class="btn" data-act="close-dialog">Cancel</button><button class="btn primary" id="a-save">Save job</button></div>
    </form>`);
  const $ = (id) => w.querySelector('#' + id);
  const st = $('a-st');
  st.onchange = () => { $('a-datewrap').hidden = !['oa', 'interview'].includes(st.value); };
  $('a-fill').onclick = async () => {
    const url = $('a-url').value.trim();
    if (!url) { $('a-fillmsg').textContent = 'Paste a link first.'; return; }
    $('a-fill').disabled = true; $('a-fillmsg').textContent = 'Reading the page…';
    try {
      const m = await api('POST', '/api/fetch-meta', { url });
      if (m.title && !$('a-title').value) $('a-title').value = m.title;
      if (m.company && !$('a-co').value) $('a-co').value = m.company;
      if (m.location && !$('a-loc').value) $('a-loc').value = m.location;
      const srcOpt = [...$('a-src').options].find((o) => m.source && m.source.toLowerCase().includes(o.text.toLowerCase().split(' ')[0]));
      if (srcOpt) $('a-src').value = srcOpt.value;
      $('a-fillmsg').innerHTML = m.duplicate
        ? `<span class="danger">You already have this job: ${esc(m.duplicate.title)} at ${esc(m.duplicate.company)}. <a href="#/job/${m.duplicate.id}" data-act="close-dialog">Open it</a></span>`
        : (m.title ? 'Filled in what the page shows. Check it below.' : 'The page didn’t show the details. Type them below.');
    } catch (err) { $('a-fillmsg').textContent = err.message; }
    $('a-fill').disabled = false;
  };
  let force = false;
  $('f-add').onsubmit = async (e) => {
    e.preventDefault();
    $('a-save').disabled = true; $('a-err').textContent = '';
    const body = {
      url: $('a-url').value.trim(), title: $('a-title').value.trim(), company: $('a-co').value.trim(), location: $('a-loc').value.trim(),
      source: $('a-src').value, state: st.value, stageDate: $('a-datewrap').hidden ? '' : $('a-date').value,
      contactName: $('a-cn').value.trim(), contactEmail: $('a-ce').value.trim(), notes: $('a-notes').value.trim(), force
    };
    try {
      const { job } = await api('POST', '/api/jobs', body);
      S.jobs.unshift(job);
      closeDialog();
      const target = { recruiter: 'applied', referral: 'applied', direct: 'applied', oa: 'process', interview: 'process', saved: 'starred' }[body.state];
      toast(`Saved to ${VIEWS.find((v) => v.key === target).label}`);
      if (location.hash === `#/v/${target}`) rerender(); else location.hash = `#/v/${target}`;
    } catch (err) {
      if (err.status === 409) {
        force = true;
        $('a-err').innerHTML = `${esc(err.message)} <a href="#/job/${esc(err.data.existingId)}" data-act="close-dialog">Open it</a> or press Save again to add it anyway.`;
      } else $('a-err').textContent = err.message;
      $('a-save').disabled = false;
    }
  };
}

function openImportDialog() {
  const w = openDialog(`
    <div class="dialog-head"><div><h2>Import jobs</h2><p class="muted small" style="margin:4px 0 0">Paste the JSON from your Gemini chat (see README for the prompt). Duplicates are skipped.</p></div>
      <button class="btn icon" data-act="close-dialog" aria-label="Close" style="border:0;background:#F2F2EF">${icon.x}</button></div>
    <div class="field"><label for="i-json">JSON</label><textarea id="i-json" class="textarea mono" rows="12" placeholder='{"jobs": [{"title": "...", "company": "...", "url": "...", "contacts": [...], "draft": {...}}]}'></textarea></div>
    <div class="err" id="i-err"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn" data-act="close-dialog">Cancel</button><button class="btn primary" id="i-go">Import</button></div>`);
  w.querySelector('#i-go').onclick = async () => {
    const txt = w.querySelector('#i-json').value.trim();
    const err = w.querySelector('#i-err');
    let data;
    try {
      const m = txt.match(/```(?:json)?\s*([\s\S]*?)```/);
      data = JSON.parse(m ? m[1] : txt);
    } catch { err.textContent = 'That is not valid JSON. Copy only the JSON part.'; return; }
    try {
      const r = await api('POST', '/api/import', data);
      closeDialog();
      await loadState();
      S.view = 'today';
      location.hash = '#/v/today';
      rerender();
      toast(`${r.added} added · ${r.duplicates} duplicates skipped${r.errors ? ` · ${r.errors} skipped (missing role or company)` : ''}`);
    } catch (e2) { err.textContent = e2.message; }
  };
}

// ---------------- job detail ----------------
function gmailUrl(to, subject, body) {
  const p = new URLSearchParams({ view: 'cm', fs: '1', to: to || '', su: subject || '', body: body || '' });
  return `https://mail.google.com/mail/?${p}`;
}

function renderJob(id, keepScroll) {
  const j = S.jobs.find((x) => x.id === id);
  if (!j) { $app.innerHTML = `<div class="page"><a href="#/v/${S.view}">← Back</a><div class="empty-state">This job no longer exists. It may have been cleaned up.</div></div>`; return; }
  const y = window.scrollY;
  const ed = canEdit();
  const draft = j.draft || { to: '', subject: '', body: '' };
  const emails = (j.contacts || []).filter((c) => c.email);
  const toVal = draft.to || emails.find((c) => c.draft)?.email || emails[0]?.email || '';
  const selContact = emails.find((c) => c.email === toVal);
  const shown = selContact?.draft || draft;
  const draftCount = (j.contacts || []).filter((c) => c.draft).length;
  const draftNote = draftCount > 1 ? `Drafts for ${draftCount} people · pick one in To`
    : (j.draft || draftCount) ? 'Written for you · you can edit it' : 'No draft yet · write one here';
  const links = [j.url ? `<a href="${esc(j.url)}" target="_blank" rel="noopener noreferrer">View posting ↗</a>` : '',
    ...(j.altLinks || []).map((a) => `<a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">Also on ${esc(a.source || 'another site')} ↗</a>`)].filter(Boolean).join(' · ');
  const backView = VIEWS.find((v) => v.key === S.view);

  $app.innerHTML = `<div class="page">
    <a href="#/v/${S.view}">← Back to ${esc(backView.key === 'all' ? 'all jobs' : backView.label)}</a>
    <header class="head" style="align-items:flex-start">
      <div style="display:flex;flex-direction:column;gap:6px;min-width:0">
        <div class="title-row"><h1 style="margin:0;font-size:26px">${esc(j.title)}</h1>${badges(j)}</div>
        <div class="meta">${[j.company, j.location, j.source, `added ${fmtFull(j.createdAt)}`].filter(Boolean).map(esc).join(' · ')}${links ? ' · ' + links : ''}</div>
      </div>
      ${ed ? `<div class="actions">
        ${j.status === 'trash' ? `<button class="btn" data-act="restore" data-id="${j.id}">Restore</button>` : `
        <button class="btn ${j.starred ? 'on-star' : ''}" data-act="star" data-id="${j.id}" aria-pressed="${!!j.starred}">${icon.star}${j.starred ? 'Starred' : 'Star'}</button>
        ${['new', 'emailed'].includes(j.status) ? `<button class="btn ${j.status === 'emailed' ? 'on-mail' : ''}" data-act="emailed" data-id="${j.id}">${icon.mail}Email sent</button>` : ''}
        ${statusButton(j)}
        <button class="btn" data-act="remove" data-id="${j.id}">${icon.trash}Remove</button>
        ${S.menu === j.id ? statusMenu(j) : ''}`}
      </div>` : ''}
    </header>

    ${j.status === 'process' && ed ? `<div class="panel" style="flex-direction:row;flex-wrap:wrap;align-items:flex-end;gap:12px">
      <div class="field" style="flex:1 1 240px"><label for="d-date">${esc(stageLabel(j))}: date and time</label><input id="d-date" class="input" type="datetime-local" value="${esc(/^\d{4}-\d{2}-\d{2}T/.test(j.stageDate || '') ? j.stageDate.slice(0, 16) : '')}"></div>
      <button class="btn primary" id="d-date-save">Save date</button>
      ${j.stageDate ? `<span class="muted small" style="align-self:center">Currently: ${esc(stageDateText(j.stageDate))}</span>` : ''}
    </div>` : ''}

    <div class="cols">
      <div class="col-main">
        <section class="panel" aria-labelledby="dr-h">
          <div class="row" style="justify-content:space-between"><h2 id="dr-h">Email draft</h2><span class="small muted" id="dr-status">${esc(draftNote)}</span></div>
          <div class="field"><label for="dr-to">To</label>
            ${emails.length ? `<select id="dr-to" class="select">${emails.map((c) => `<option value="${esc(c.email)}" ${c.email === toVal ? 'selected' : ''}>${esc(c.name ? `${c.name} · ${c.email}` : c.email)}${c.draft ? ' · draft ready' : ''}</option>`).join('')}</select>`
              : `<input id="dr-to" class="input" type="email" value="${esc(toVal)}" placeholder="Add a contact on the right, or type an email">`}</div>
          <div class="field"><label for="dr-sub">Subject</label><input id="dr-sub" class="input" value="${esc(shown.subject)}" ${ed ? '' : 'readonly'}></div>
          <div class="field"><label for="dr-body">Message</label><textarea id="dr-body" class="textarea" rows="12" ${ed ? '' : 'readonly'}>${esc(shown.body)}</textarea></div>
          <div class="row">
            <button class="btn primary" id="dr-gmail">Open in Gmail</button>
            <button class="btn" id="dr-copy">Copy text</button>
            ${ed ? `<button class="btn" id="dr-save">Save draft</button>` : ''}
            ${ed && j.status === 'new' ? `<button class="btn" data-act="emailed" data-id="${j.id}">Mark as sent</button>` : ''}
          </div>
          <p class="small muted" style="margin:0">“Open in Gmail” opens a filled-in email. Attach your resume and press send there, then come back and mark it as sent.</p>
        </section>

        ${ed ? `<details class="panel"><summary style="cursor:pointer;font-weight:600">Edit job details</summary>
          <form id="f-edit" style="display:flex;flex-direction:column;gap:12px;margin-top:12px">
            <div class="grid2">
              <div class="field"><label for="e-title">Role</label><input id="e-title" class="input" value="${esc(j.title)}" required></div>
              <div class="field"><label for="e-co">Company</label><input id="e-co" class="input" value="${esc(j.company)}" required></div>
              <div class="field"><label for="e-loc">Location</label><input id="e-loc" class="input" value="${esc(j.location)}"></div>
              <div class="field"><label for="e-dom">Company domain (for Hunter)</label><input id="e-dom" class="input" value="${esc(j.domain)}" placeholder="acme.com"></div>
            </div>
            <div class="field"><label for="e-url">Job link</label><input id="e-url" class="input" type="url" value="${esc(j.url)}"></div>
            <div><button class="btn primary">Save details</button></div>
          </form></details>` : ''}
      </div>

      <aside class="col-side">
        <section class="panel" aria-labelledby="pp-h">
          <div class="row" style="justify-content:space-between"><h2 id="pp-h">People</h2>
            ${ed && S.hunterConfigured && (j.contacts || []).some(needsCheck) ? `<button class="btn sm" id="h-checkall">Check all with Hunter</button>` : ''}</div>
          ${ed && S.hunterConfigured && (j.contacts || []).some(needsCheck) ? `<span class="small muted" style="margin-top:-8px">${(j.contacts || []).filter(needsCheck).length} email${(j.contacts || []).filter(needsCheck).length > 1 ? 's' : ''} not checked yet. Hunter finds each person’s real email by name (about 1 credit each, nothing if not found).</span>` : ''}
          ${(j.contacts || []).length ? j.contacts.map((c, i) => `<div class="person">
            <div class="person-top"><span class="row" style="gap:6px"><b style="font-size:14px">${esc(c.name || c.email)}</b>${liLink(c, true)}</span>
              <span class="row" style="gap:6px">${c.draft ? '<span class="badge b-mail">Draft</span>' : ''}${emailBadge(c)}${c.confidence != null && isChecked(c) ? `<span class="small" style="color:var(--ok-fg);font-weight:600">${esc(c.confidence)}%</span>` : ''}</span></div>
            ${c.role ? `<span class="small muted">${esc(c.role)}</span>` : ''}
            ${c.email ? `<span class="mono">${esc(c.email)}</span>` : '<span class="small muted">No email yet</span>'}
            ${c.previousEmail && c.previousEmail !== c.email ? `<span class="small muted">Was ${esc(c.previousEmail)}</span>` : ''}
            ${ed ? `<div class="row" style="margin-top:4px">
              ${c.email ? `<button class="btn sm" data-act="copy" data-text="${esc(c.email)}">Copy</button>` : ''}
              ${S.hunterConfigured && (c.name || '').includes(' ') && !isChecked(c) ? `<button class="btn sm" data-hfix="${i}">${c.email ? 'Fix with Hunter' : 'Find with Hunter'}</button>` : ''}
              ${S.hunterConfigured && c.email && !c.verify ? `<button class="btn sm" data-hverify="${i}">Verify</button>` : ''}
              <button class="btn sm" data-editcontact="${i}">Edit email</button>
              <button class="btn sm red" data-delcontact="${i}">Remove</button></div>` : ''}
          </div>`).join('') : '<p class="muted small" style="margin:0">No contacts yet.</p>'}
          ${ed ? `<details><summary style="cursor:pointer;font-size:13px;font-weight:600">Add a contact yourself</summary>
            <form id="f-contact" style="display:flex;flex-direction:column;gap:8px;margin-top:10px">
              <label for="c-name" class="sr">Name</label><input id="c-name" class="input" placeholder="Name">
              <label for="c-role" class="sr">Role</label><input id="c-role" class="input" placeholder="Role, e.g. Recruiter">
              <label for="c-email" class="sr">Email</label><input id="c-email" class="input" type="email" placeholder="Email (leave empty to find it with Hunter)">
              <label for="c-li" class="sr">LinkedIn profile</label><input id="c-li" class="input" type="url" placeholder="LinkedIn profile link (optional)">
              <div><button class="btn">Add contact</button></div>
            </form></details>` : ''}
          ${ed && S.hunterConfigured ? `<div style="display:flex;flex-direction:column;gap:8px;padding-top:10px;border-top:1px solid var(--line2)">
            <span style="font-size:13px;font-weight:600">Find people with Hunter</span>
            <div class="field"><label for="h-dom">Company domain</label><input id="h-dom" class="input" value="${esc(j.domain)}" placeholder="e.g. ${esc((j.company || 'acme').toLowerCase().replace(/[^a-z0-9]/g, ''))}.com"></div>
            <div class="row"><label for="h-name" class="sr">Full name</label><input id="h-name" class="input grow" placeholder="Full name of a person"><button class="btn" id="h-find">Find email</button></div>
            <div class="row">
              <label for="h-dept" class="sr">Department</label><select id="h-dept" class="select grow"><option value="hr">HR / recruiting</option><option value="it">Engineering / IT</option><option value="management">Management</option><option value="executive">Executives</option><option value="">Any department</option></select>
              <label for="h-lim" class="sr">How many</label><select id="h-lim" class="select" style="width:auto"><option value="1">1 person</option><option value="3" selected>3 people</option><option value="5">5 people</option></select>
            </div>
            <button class="btn" id="h-list">List people at this company</button>
            <span class="small muted" data-hunter-pill>${esc(hunterText())}</span>
            <span class="small muted">About 1 credit per email found. Nothing found costs nothing.</span>
          </div>` : ''}
        </section>

        <section class="panel" aria-labelledby="nt-h">
          <div class="row" style="justify-content:space-between"><h2 id="nt-h">Notes</h2><span class="small muted" id="nt-status"></span></div>
          <label for="nt" class="sr">Notes</label>
          <textarea id="nt" class="textarea" rows="4" ${ed ? '' : 'readonly'} placeholder="e.g. Ask Rahul for a referral first">${esc(j.notes)}</textarea>
        </section>

        <section class="panel" aria-labelledby="ac-h">
          <h2 id="ac-h">Activity</h2>
          <div class="activity">${(j.activity || []).map((a) => `<div><span>${esc(a.text)}</span><span class="muted" style="white-space:nowrap">${esc(fmtFull(a.at))}</span></div>`).join('') || '<span class="muted">Nothing yet.</span>'}</div>
        </section>
      </aside>
    </div>
  </div>`;
  if (keepScroll) window.scrollTo(0, y);
  wireJob(j);
}

function wireJob(j) {
  const $ = (id) => document.getElementById(id);
  const draftNow = () => ({ to: $('dr-to').value.trim(), subject: $('dr-sub').value, body: $('dr-body').value });
  const toEl = $('dr-to');
  if (toEl.tagName === 'SELECT') toEl.onchange = () => {
    const c = (j.contacts || []).find((x) => x.email === toEl.value);
    const d = c?.draft || (j.draft && j.draft.to === toEl.value ? j.draft : null);
    const who = c?.name || toEl.value;
    if (d) { $('dr-sub').value = d.subject || ''; $('dr-body').value = d.body || ''; $('dr-status').textContent = `Draft for ${who}`; }
    else $('dr-status').textContent = `No draft for ${who} yet · edit the text below and save it for them`;
  };
  $('dr-gmail').onclick = () => { const d = draftNow(); window.open(gmailUrl(d.to, d.subject, d.body), '_blank', 'noopener'); };
  $('dr-copy').onclick = async () => { const d = draftNow(); try { await navigator.clipboard.writeText(`${d.subject}\n\n${d.body}`); toast('Copied'); } catch { toast('Could not copy'); } };
  if (!canEdit()) return;
  $('dr-save').onclick = async () => {
    const d = draftNow();
    const job = await patch(j.id, { draft: d });
    if (job) { const c = (job.contacts || []).find((x) => x.email === d.to); toast(c ? `Draft saved for ${c.name || c.email}` : 'Draft saved'); }
  };
  const nt = $('nt');
  nt.onblur = async () => {
    if (nt.value === (j.notes || '')) return;
    try { const { job } = await api('PATCH', `/api/jobs/${j.id}`, { notes: nt.value }); replaceJob(job); j.notes = job.notes; $('nt-status').textContent = 'Saved'; } catch (e) { toast(e.message); }
  };
  const ds = $('d-date-save');
  if (ds) ds.onclick = () => patch(j.id, { stageDate: $('d-date').value }, { toast: () => toast('Date saved') });
  const fe = $('f-edit');
  if (fe) fe.onsubmit = (e) => {
    e.preventDefault();
    patch(j.id, { title: $('e-title').value, company: $('e-co').value, location: $('e-loc').value, domain: $('e-dom').value.trim().toLowerCase(), url: $('e-url').value.trim() }, { toast: () => toast('Saved') });
  };
  const fc = $('f-contact');
  if (fc) fc.onsubmit = async (e) => {
    e.preventDefault();
    try { const { job } = await api('POST', `/api/jobs/${j.id}/contacts`, { name: $('c-name').value, role: $('c-role').value, email: $('c-email').value, linkedin: $('c-li').value }); replaceJob(job); renderJob(j.id, true); toast('Contact added'); } catch (err) { toast(err.message); }
  };
  document.querySelectorAll('[data-delcontact]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Remove this contact?')) return;
      try { const { job } = await api('DELETE', `/api/jobs/${j.id}/contacts/${b.dataset.delcontact}`); replaceJob(job); renderJob(j.id, true); } catch (err) { toast(err.message); }
    };
  });
  const hunterBtn = async (b, url, busy, done) => {
    const label = b.textContent; b.disabled = true; b.textContent = busy;
    try { const r = await api('POST', url); replaceJob(r.job); renderJob(j.id, true); done(r); loadHunter(true); }
    catch (err) { toast(err.message); b.disabled = false; b.textContent = label; }
  };
  document.querySelectorAll('[data-hfix]').forEach((b) => {
    b.onclick = () => hunterBtn(b, `/api/jobs/${j.id}/contacts/${b.dataset.hfix}/hunter`, 'Searching…', (r) => toast(r.outcome.text));
  });
  document.querySelectorAll('[data-hverify]').forEach((b) => {
    b.onclick = () => hunterBtn(b, `/api/jobs/${j.id}/contacts/${b.dataset.hverify}/hunter?mode=verify`, 'Checking…', (r) => toast(r.outcome.text));
  });
  const ca = $('h-checkall');
  if (ca) ca.onclick = () => {
    const n = (j.contacts || []).filter(needsCheck).length;
    if (!confirm(`Check ${n} email${n > 1 ? 's' : ''} with Hunter? Uses up to about ${n} credit${n > 1 ? 's' : ''}.`)) return;
    hunterBtn(ca, `/api/jobs/${j.id}/hunter/check-all`, 'Checking…', (r) => {
      const c = r.counts; const parts = [];
      if (c.replaced) parts.push(`${c.replaced} corrected`); if (c.found) parts.push(`${c.found} found`);
      if (c.confirmed) parts.push(`${c.confirmed} confirmed`); if (c.verified) parts.push(`${c.verified} checked`);
      if (c.not_found) parts.push(`${c.not_found} not found`);
      toast((parts.join(' · ') || 'Nothing to check') + (c.stopped ? ` · stopped: ${c.stopped}` : ''));
    });
  };
  document.querySelectorAll('[data-editcontact]').forEach((b) => {
    b.onclick = async () => {
      const c = j.contacts[Number(b.dataset.editcontact)];
      const email = prompt(`Email for ${c.name || 'this contact'}:`, c.email || '');
      if (email === null) return;
      try { const { job } = await api('PATCH', `/api/jobs/${j.id}/contacts/${b.dataset.editcontact}`, { email: email.trim() }); replaceJob(job); renderJob(j.id, true); toast('Email updated'); }
      catch (err) { toast(err.message); }
    };
  });
  const hf = $('h-find');
  if (hf) hf.onclick = async () => {
    hf.disabled = true; hf.textContent = 'Searching…';
    try {
      const { job } = await api('POST', `/api/jobs/${j.id}/hunter/find`, { fullName: $('h-name').value.trim(), domain: $('h-dom').value.trim() });
      replaceJob(job); renderJob(j.id, true); toast('Email found'); loadHunter(true);
    } catch (err) { toast(err.message); hf.disabled = false; hf.textContent = 'Find email'; }
  };
  const hl = $('h-list');
  if (hl) hl.onclick = async () => {
    hl.disabled = true; hl.textContent = 'Searching…';
    try {
      const r = await api('POST', `/api/jobs/${j.id}/hunter/domain-search`, { domain: $('h-dom').value.trim(), department: $('h-dept').value, limit: $('h-lim').value });
      replaceJob(r.job); renderJob(j.id, true); toast(r.found ? `${r.found} found · ${r.added} new` : 'Nobody found. No credits used.'); loadHunter(true);
    } catch (err) { toast(err.message); hl.disabled = false; hl.textContent = 'List people at this company'; }
  };
}

// ---------------- settings ----------------
let newTokenShown = null;
let newMcpShown = null;
async function renderSettings() {
  if (!isOwner()) { location.hash = '#/v/today'; return; }
  $app.innerHTML = `<div class="shell">${sidebar('settings')}<main class="main"><div class="boot">Loading settings…</div></main></div>`;
  let d;
  try { d = await api('GET', '/api/settings'); } catch (e) { document.querySelector('.main').innerHTML = `<div class="banner">${esc(e.message)}</div>`; return; }
  const s = d.settings;
  const hourOpts = [[12, '12 hours'], [24, '24 hours'], [48, '48 hours'], [168, '7 days'], [720, '30 days']];
  if (!hourOpts.some(([v]) => v === s.sessionHours)) hourOpts.push([s.sessionHours, `${s.sessionHours} hours`]);
  const example = `curl -X POST ${d.ingestUrl} \\
  -H "Authorization: Bearer $JOBDESK_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "jobs": [
      {
        "title": "Senior Backend Engineer",
        "company": "Acme",
        "location": "Bengaluru · Hybrid",
        "url": "https://www.linkedin.com/jobs/view/1234567890",
        "source": "LinkedIn",
        "contacts": [
          { "name": "Priya R", "role": "Recruiter",
            "email": "priya@acme.com", "confidence": 92 }
        ],
        "draft": { "subject": "...", "body": "..." }
      }
    ]
  }'`;

  document.querySelector('.main').innerHTML = `
    <div class="head"><div><h1>Settings</h1><p>Who can sign in, how jobs get in, and how duplicates and cleanup work.</p></div></div>

    <section class="panel" aria-labelledby="s-auth">
      <h2 id="s-auth">Sign-in &amp; people</h2>
      <div class="field"><span class="label">People who can sign in</span>
        <div class="list-row"><span class="mono">${esc(d.owner)}</span><span class="row" style="gap:8px"><span class="badge b-dark">Owner</span><span class="small muted">Set on the server · can’t be removed</span></span></div>
        ${d.users.map((u) => `<div class="list-row"><span class="mono">${esc(u.email)}</span><span class="row" style="gap:8px">
          <label class="sr" for="r-${esc(u.email)}">Access for ${esc(u.email)}</label>
          <select class="select" style="height:36px;width:auto" id="r-${esc(u.email)}" data-userrole="${esc(u.email)}"><option value="view" ${u.role === 'view' ? 'selected' : ''}>Can view</option><option value="edit" ${u.role === 'edit' ? 'selected' : ''}>Can edit</option></select>
          <button class="btn sm red" data-deluser="${esc(u.email)}">Remove</button></span></div>`).join('')}
        <form id="f-user" class="row">
          <label for="u-email" class="sr">Email to allow</label><input id="u-email" class="input grow" type="email" placeholder="name@example.com" required>
          <label for="u-role" class="sr">Access</label><select id="u-role" class="select" style="width:auto"><option value="view">Can view</option><option value="edit">Can edit</option></select>
          <button class="btn primary">Add</button>
        </form>
        <span class="small muted">Everyone here sees your jobs. “Can view” can look but not change anything or use Hunter. “Can edit” can do everything except change these settings. Removing someone signs them out right away.</span>
      </div>
      <div class="field" style="max-width:320px"><label for="s-hours">Keep people signed in for</label>
        <select id="s-hours" class="select">${hourOpts.map(([v, l]) => `<option value="${v}" ${v === s.sessionHours ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <span class="small muted">Applies to devices already signed in too.</span></div>
      <div class="field"><span class="label">Signed-in devices</span>
        ${d.sessions.map((x) => `<div class="list-row"><span><b style="font-weight:600">${x.current ? 'This browser' : esc(x.email)}</b> · ${esc(x.ua)}</span>
          <span class="row" style="gap:8px"><span class="small muted">Signed in ${esc(fmtFull(x.createdAt))} · ends ${esc(fmtFull(x.endsAt))}</span>${x.current ? '' : `<button class="btn sm" data-delsession="${esc(x.id)}">Sign out</button>`}</span></div>`).join('') || '<span class="muted small">None</span>'}
        <div class="row"><button class="btn red" id="s-signout-all">Sign out everywhere</button>
          <span class="small muted">Login emails: ${d.emailjsConfigured ? `EmailJS connected · ${d.codes.count || 0} codes sent in ${esc(d.codes.month || 'this month')}` : '<span class="danger">EmailJS not set up</span>'}</span></div>
      </div>
    </section>

    <section class="panel" aria-labelledby="s-push">
      <div><h2 id="s-push">Send jobs to Job Desk</h2><p class="small muted" style="margin:4px 0 0">Anything that can make a web request can add jobs: the included GitHub Action, a Google Apps Script, Make, n8n.</p></div>
      <div class="field"><span class="label">Address</span>
        <div class="row"><span class="codebox grow" id="s-url">POST ${esc(d.ingestUrl)}</span><button class="btn" data-act="copy" data-text="${esc(d.ingestUrl)}">Copy</button></div></div>
      <div class="field"><span class="label">API token</span>
        ${newTokenShown ? `<div class="row"><span class="codebox grow" id="s-token">${esc(newTokenShown)}</span><button class="btn" data-act="copy" data-target="s-token">Copy</button></div>
          <span class="small danger">Copy it now. It won’t be shown again.</span>`
        : d.token ? `<div class="row"><span class="codebox grow">jd_••••••••••••••••${esc(d.token.last4)}</span><button class="btn red" id="s-token-new">Regenerate</button></div>
          <span class="small muted">Created ${esc(fmtFull(d.token.createdAt))}. Regenerating stops the old token right away.</span>`
        : `<div class="row"><span class="muted">No token yet.</span><button class="btn primary" id="s-token-new">Create token</button></div>`}
      </div>
      <div class="field"><span class="label">Example</span><pre class="code">${esc(example)}</pre></div>
    </section>

    <section class="panel" aria-labelledby="s-mcp">
      <div><h2 id="s-mcp">Connect Gemini directly</h2><p class="small muted" style="margin:4px 0 0">Add Job Desk to Gemini as a custom app. Your scheduled task can then skip jobs you already have (saving Hunter credits) and save new jobs here by itself, with no copy and paste.</p></div>
      ${newMcpShown ? `<div class="field"><span class="label">Connector link</span><div class="row"><span class="codebox grow" id="s-mcpurl">${esc(newMcpShown)}</span><button class="btn" data-act="copy" data-target="s-mcpurl">Copy</button></div>
          <span class="small danger">Copy it now. It won’t be shown again. Anyone with this link can add jobs (but not read them).</span></div>`
      : d.mcp ? `<div class="field"><span class="label">Connector link</span><div class="row"><span class="codebox grow">${esc(d.mcpBase)}••••••••${esc(d.mcp.last4)}</span><button class="btn red" id="s-mcp-new">Regenerate</button><button class="btn" id="s-mcp-off">Turn off</button></div>
          <span class="small muted">Created ${esc(fmtFull(d.mcp.createdAt))}. Regenerating turns off the old link; then update it in Gemini.</span></div>`
      : `<div class="row"><span class="muted">Not set up.</span><button class="btn primary" id="s-mcp-new">Create connector link</button></div>`}
      <ol class="small muted" style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px">
        <li>On a computer, open gemini.google.com → <b>Settings → Connected Apps</b> → under <b>Custom apps</b>, <b>Add a custom app</b>.</li>
        <li>Paste the connector link and press <b>Next</b>. No sign-in is needed.</li>
        <li>Add the instructions from the README (section “Connect Gemini directly”) to your scheduled task.</li>
      </ol>
    </section>

    <section class="panel" aria-labelledby="s-awake">
      <div><h2 id="s-awake">Wake up for Gemini</h2><p class="small muted" style="margin:4px 0 0">Render’s free plan puts Job Desk to sleep after 15 minutes without visitors, and waking takes about a minute, so Gemini’s calls can time out. A sleeping app can’t wake itself, so Job Desk adds a small scheduled job to your <b>${esc(d.dataRepo || 'data')}</b> repo on GitHub that opens Job Desk at your chosen time. Job Desk then stays awake for the window you pick.</p></div>
      <div class="field" role="radiogroup" aria-label="Wake-up mode" style="gap:8px">
        <label class="check"><input type="radio" name="wmode" value="off" ${d.wake.mode === 'off' ? 'checked' : ''}><span>Sleep normally</span></label>
        <label class="check"><input type="radio" name="wmode" value="window" ${d.wake.mode === 'window' ? 'checked' : ''} ${d.githubStorage ? '' : 'disabled'}><span>Wake up every day at a set time${d.githubStorage ? '' : ' <span class="small muted">(needs GitHub storage)</span>'}</span></label>
        <label class="check"><input type="radio" name="wmode" value="always" ${d.wake.mode === 'always' ? 'checked' : ''}><span>Stay awake all the time <span class="small muted">· uses about 720–744 of Render’s 750 free hours a month; only if Job Desk is your only free web service</span></span></label>
      </div>
      <div class="row" id="w-window" ${d.wake.mode === 'window' ? '' : 'hidden'}>
        <div class="field"><label for="w-time">Wake up at (your time)</label><input id="w-time" class="input" type="time" value="${esc(d.wake.time)}" style="width:160px"></div>
        <div class="field"><label for="w-min">Then stay awake for</label><select id="w-min" class="select" style="width:180px">
          ${[[30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [180, '3 hours']].map(([v, l]) => `<option value="${v}" ${v === d.wake.minutes ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      </div>
      <span class="small muted" id="w-hint" ${d.wake.mode === 'window' ? '' : 'hidden'}>GitHub sometimes starts scheduled jobs a few minutes late. Set this about 15 minutes before your Gemini task runs.</span>
      <div class="row"><button class="btn primary" id="w-save">Save wake-up</button>
        ${d.wake.status ? `<span class="small" style="color:${d.wake.status.ok ? 'var(--ok-fg)' : 'var(--danger)'}">${esc(d.wake.status.message)}</span>` : ''}</div>
    </section>

    <section class="panel" aria-labelledby="s-dup">
      <h2 id="s-dup">Duplicates &amp; cleanup</h2>
      <div class="check"><input type="checkbox" id="s-cross" ${s.crossSiteMatch ? 'checked' : ''}><label for="s-cross"><b style="font-weight:500">Also catch the same job posted on another site</b><br><span class="small muted">Same company and title within the cleanup window. The extra link is added to the existing job. Links are always checked.</span></label></div>
      <div class="grid2">
        <div class="field"><label for="s-clear">Clear untriaged jobs after (days)</label><input id="s-clear" class="input" type="number" min="1" max="90" value="${s.autoClearDays}"></div>
        <div class="field"><label for="s-trash">Delete removed jobs after (hours)</label><input id="s-trash" class="input" type="number" min="1" max="720" value="${s.trashHours}"></div>
        <div class="field"><label for="s-block">Keep blocking cleared jobs for (days)</label><input id="s-block" class="input" type="number" min="0" max="365" value="${s.blockDays}"><span class="small muted">So a job that was cleared doesn’t come back. ${d.blockedCount} links blocked right now.</span></div>
      </div>
      <div><button class="btn primary" id="s-save-clean">Save</button></div>
    </section>

    <section class="panel" aria-labelledby="s-log">
      <h2 id="s-log">Recent pushes</h2>
      <div class="scroll-x"><table><thead><tr><th>When</th><th>How</th><th>Received</th><th>Added</th><th>Duplicates</th><th>Result</th></tr></thead><tbody>
        ${d.ingestLog.map((l) => `<tr><td>${esc(fmtFull(l.at))}</td><td>${esc(l.via || 'API')}</td><td>${l.received ?? '—'}</td><td>${l.added ?? '—'}</td><td>${l.duplicates ?? '—'}</td>
          <td style="font-weight:600;color:${l.ok ? 'var(--ok-fg)' : 'var(--danger)'}">${esc(l.ok ? (l.errors ? `OK · ${l.errors} skipped` : 'OK') : (l.message || 'Failed'))}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nothing yet.</td></tr>'}
      </tbody></table></div>
      <span class="small muted">Data is stored in ${esc(d.storage)}.</span>
    </section>`;
  wireSettings();
}

function wireSettings() {
  const $ = (id) => document.getElementById(id);
  const save = async (body, msg = 'Saved') => {
    try { const r = await api('PATCH', '/api/settings', body); S.settings = r.settings; toast(msg); } catch (e) { toast(e.message); }
  };
  $('f-user').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/settings/users', { email: $('u-email').value, role: $('u-role').value }); newTokenShown = null; renderSettings(); toast('Added. They can sign in with their email now.'); } catch (err) { toast(err.message); }
  };
  document.querySelectorAll('[data-userrole]').forEach((sel) => {
    sel.onchange = async () => { try { await api('PATCH', `/api/settings/users/${encodeURIComponent(sel.dataset.userrole)}`, { role: sel.value }); toast('Access changed'); } catch (e) { toast(e.message); } };
  });
  document.querySelectorAll('[data-deluser]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm(`Remove ${b.dataset.deluser}? They will be signed out.`)) return;
      try { await api('DELETE', `/api/settings/users/${encodeURIComponent(b.dataset.deluser)}`); renderSettings(); } catch (e) { toast(e.message); }
    };
  });
  document.querySelectorAll('[data-delsession]').forEach((b) => {
    b.onclick = async () => { try { await api('DELETE', `/api/settings/sessions/${b.dataset.delsession}`); renderSettings(); } catch (e) { toast(e.message); } };
  });
  $('s-hours').onchange = () => save({ sessionHours: Number($('s-hours').value) }, 'Session length saved');
  $('s-signout-all').onclick = async () => {
    if (!confirm('Sign out every device, including this one?')) return;
    try { await api('POST', '/api/settings/signout-all'); } catch { /* ignore */ }
    S.me = null; location.hash = ''; renderLogin();
  };
  const tn = $('s-token-new');
  if (tn) tn.onclick = async () => {
    if (tn.textContent.includes('Regenerate') && !confirm('Make a new token? Anything using the old one stops working until you update it.')) return;
    try { const r = await api('POST', '/api/settings/token'); newTokenShown = r.token; await renderSettings(); newTokenShown = null; } catch (e) { toast(e.message); }
  };
  document.querySelectorAll('input[name="wmode"]').forEach((r) => {
    r.onchange = () => { const w = r.value === 'window'; $('w-window').hidden = !w; $('w-hint').hidden = !w; };
  });
  $('w-save').onclick = async () => {
    const mode = document.querySelector('input[name="wmode"]:checked')?.value || 'off';
    const btn = $('w-save'); btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const r = await api('POST', '/api/settings/wake', { mode, time: $('w-time').value, minutes: Number($('w-min').value), tzOffset: -new Date().getTimezoneOffset() });
      await renderSettings();
      toast(r.wake.status?.ok ? 'Wake-up saved' : 'Could not save the wake-up. See the message in Settings.');
    } catch (e) { toast(e.message); btn.disabled = false; btn.textContent = 'Save wake-up'; }
  };
  const mn = $('s-mcp-new');
  if (mn) mn.onclick = async () => {
    if (mn.textContent.includes('Regenerate') && !confirm('Make a new connector link? The old one stops working until you update it in Gemini.')) return;
    try { const r = await api('POST', '/api/settings/mcp'); newMcpShown = r.url; await renderSettings(); newMcpShown = null; } catch (e) { toast(e.message); }
  };
  const mo = $('s-mcp-off');
  if (mo) mo.onclick = async () => {
    if (!confirm('Turn off the Gemini connector link?')) return;
    try { await api('DELETE', '/api/settings/mcp'); renderSettings(); toast('Connector turned off'); } catch (e) { toast(e.message); }
  };
  $('s-save-clean').onclick = () => save({
    crossSiteMatch: $('s-cross').checked, autoClearDays: Number($('s-clear').value), trashHours: Number($('s-trash').value), blockDays: Number($('s-block').value)
  });
}

// ---------------- boot ----------------
(async function boot() {
  try {
    const me = await api('GET', '/api/auth/me');
    S.login.setup = me.setupProblems || [];
    S.login.emailReady = me.emailReady;
    if (me.user) { await loadState(); }
  } catch (e) {
    $app.innerHTML = `<div class="page"><div class="banner">${esc(e.message)}</div></div>`;
    return;
  }
  route();
  setInterval(refreshIfIdle, 60000);
})();

// Jobs added by Gemini or the daily run appear without a manual reload.
let refreshing = false;
async function refreshIfIdle() {
  if (!S.me || refreshing || document.hidden) return;
  if (document.querySelector('.overlay') || S.menu) return;
  const active = document.activeElement;
  if (active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) && active.id !== 'q') return;
  refreshing = true;
  try {
    const before = S.jobs.length;
    await loadState();
    if (document.getElementById('list')) {
      renderList();
      const added = S.jobs.length - before;
      if (added > 0) toast(`${added} new job${added > 1 ? 's' : ''} arrived`);
    }
  } catch { /* offline or signed out: ignore */ }
  refreshing = false;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshIfIdle(); });
window.addEventListener('focus', refreshIfIdle);
