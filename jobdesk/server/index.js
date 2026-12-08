import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, configProblems, emailjsConfigured } from './config.js';
import { db, loadDb, markDirty, flush, lastSaveError } from './store.js';
import {
  requestCode, verifyCode, setSessionCookie, clearSessionCookie, currentUser, requireRole,
  signOut, signOutAll, signOutEmail, newIngestToken, checkIngestToken, newMcpSecret, removeMcpSecret
} from './auth.js';
import { mountMcp } from './mcp.js';
import { syncWakeWorkflow, startKeepAwake, inWakeWindow } from './wake.js';
import {
  ingestJobs, logIngest, runCleanup, applyUpdate, deleteJobNow, buildJob, applyInitialState,
  findDuplicate, isKept
} from './jobs.js';
import * as hunter from './hunter.js';
import { fetchJobMeta } from './fetchMeta.js';
import { now, str, isEmail, addActivity } from './util.js';
import { linkedinUrl } from './jobs.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  next();
});

let bootError = null;
let lastCleanup = 0;
function maybeCleanup() {
  if (now() - lastCleanup > 10 * 60 * 1000) { lastCleanup = now(); runCleanup(); }
}

app.get('/healthz', (req, res) => res.json({ ok: !bootError }));

// Nothing here uses OAuth; answer discovery requests plainly so connector clients don't get the web page.
app.all('/.well-known/*', (req, res) => res.status(404).json({ error: 'Not found' }));

// Everything under /api and /mcp needs the data loaded.
app.use(['/api', '/mcp'], (req, res, next) => {
  if (bootError) return res.status(503).json({ error: `The app could not load its data: ${bootError}` });
  next();
});

mountMcp(app);

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => {
  console.error(e);
  res.status(e.status || 500).json({ error: e.message || 'Something went wrong.' });
});

// ---------------- Auth ----------------
app.get('/api/auth/me', (req, res) => {
  const u = currentUser(req);
  res.json({ user: u ? { email: u.email, role: u.role } : null, setupProblems: configProblems(), emailReady: emailjsConfigured() || config.logCodes });
});

app.post('/api/auth/request-code', wrap(async (req, res) => {
  const r = await requestCode(req.body?.email, req.ip);
  res.status(r.status).json(r.body);
}));

app.post('/api/auth/verify', (req, res) => {
  const r = verifyCode(req.body?.email, req.body?.code, req.get('User-Agent'));
  if (r.error) return res.status(400).json({ error: r.error });
  setSessionCookie(res, r.sid);
  res.json({ ok: true });
});

app.post('/api/auth/logout', requireRole('view'), (req, res) => {
  signOut(req.user.idHash);
  clearSessionCookie(res);
  res.json({ ok: true });
});

// ---------------- Push jobs in (API token) ----------------
function jobsFromBody(body) {
  if (Array.isArray(body)) return body;
  if (body && Array.isArray(body.jobs)) return body.jobs;
  return null;
}

app.get('/api/ingest', (req, res) => {
  if (!checkIngestToken(req)) return res.status(401).json({ error: 'Missing or wrong API token.' });
  res.json({ ok: true, message: 'Token works. POST jobs to this same address.' });
});

app.post('/api/ingest', (req, res) => {
  if (!checkIngestToken(req)) {
    logIngest({ ok: false, message: 'Rejected: wrong or missing token' });
    return res.status(401).json({ error: 'Missing or wrong API token.' });
  }
  const list = jobsFromBody(req.body);
  if (!list) return res.status(400).json({ error: 'Send JSON like {"jobs": [ ... ]}' });
  if (list.length > 300) return res.status(400).json({ error: 'At most 300 jobs per request.' });
  runCleanup();
  const r = ingestJobs(list, 'pipeline');
  logIngest({ ok: true, via: 'API', received: r.received, added: r.added, duplicates: r.duplicates, errors: r.errors });
  res.json(r);
});

// ---------------- Reading ----------------
function publicSettings() {
  const s = db.settings;
  return { sessionHours: s.sessionHours, autoClearDays: s.autoClearDays, trashHours: s.trashHours, blockDays: s.blockDays, crossSiteMatch: s.crossSiteMatch };
}

app.get('/api/state', requireRole('view'), (req, res) => {
  maybeCleanup();
  res.json({
    me: { email: req.user.email, role: req.user.role },
    jobs: db.jobs.map((j) => ({ ...j, kept: isKept(j) })),
    settings: publicSettings(),
    lastRun: db.ingestLog.find((l) => l.ok) || null,
    hunterConfigured: !!config.hunterKey,
    saveError: lastSaveError,
    serverTime: now()
  });
});

app.get('/api/hunter/account', requireRole('view'), wrap(async (req, res) => {
  res.json(await hunter.account(req.query.force === '1'));
}));

// ---------------- Changing jobs ----------------
function getJob(req, res) {
  const j = db.jobs.find((x) => x.id === req.params.id);
  if (!j) { res.status(404).json({ error: 'Job not found.' }); return null; }
  return j;
}

app.post('/api/jobs', requireRole('edit'), (req, res) => {
  const b = req.body || {};
  const { job, error } = buildJob({
    title: b.title, company: b.company, location: b.location, url: b.url, source: b.source, notes: b.notes, domain: b.domain,
    contacts: (b.contactName || b.contactEmail) ? [{ name: b.contactName, email: b.contactEmail, role: b.contactRole, source: 'manual' }] : []
  }, 'manual');
  if (error) return res.status(400).json({ error: 'Role and company are required.' });
  const dup = findDuplicate(job);
  if (dup && !b.force) {
    return res.status(409).json({ error: `This looks like a job you already have: ${dup.title} at ${dup.company}.`, existingId: dup.id });
  }
  applyInitialState(job, b.state);
  if (b.stageDate) job.stageDate = str(b.stageDate, 80);
  addActivity(job, 'Added by you');
  db.jobs.unshift(job);
  markDirty();
  res.json({ job });
});

app.patch('/api/jobs/:id', requireRole('edit'), (req, res) => {
  const j = getJob(req, res); if (!j) return;
  const r = applyUpdate(j, req.body || {});
  if (r.error) return res.status(400).json(r);
  res.json({ job: j });
});

app.delete('/api/jobs/:id', requireRole('edit'), (req, res) => {
  const j = getJob(req, res); if (!j) return;
  if (j.status !== 'trash') return res.status(400).json({ error: 'Remove the job first.' });
  deleteJobNow(j.id);
  res.json({ ok: true });
});

app.post('/api/import', requireRole('edit'), (req, res) => {
  const list = jobsFromBody(req.body);
  if (!list) return res.status(400).json({ error: 'Paste JSON like {"jobs": [ ... ]} or a list of jobs.' });
  if (list.length > 300) return res.status(400).json({ error: 'At most 300 jobs at once.' });
  const r = ingestJobs(list, 'import');
  logIngest({ ok: true, via: 'Import', received: r.received, added: r.added, duplicates: r.duplicates, errors: r.errors });
  res.json(r);
});

app.post('/api/fetch-meta', requireRole('edit'), wrap(async (req, res) => {
  const url = str(req.body?.url, 1000);
  const meta = await fetchJobMeta(url);
  const { job } = buildJob({ title: meta.title || 'x', company: meta.company || 'x', url }, 'manual');
  const dup = job ? findDuplicate({ ...job, fp: meta.title && meta.company ? job.fp : null }) : null;
  res.json({ ...meta, duplicate: dup ? { id: dup.id, title: dup.title, company: dup.company } : null });
}));

// Contacts
app.post('/api/jobs/:id/contacts', requireRole('edit'), (req, res) => {
  const j = getJob(req, res); if (!j) return;
  const name = str(req.body?.name, 120); const email = str(req.body?.email, 200).toLowerCase();
  if (!name && !email) return res.status(400).json({ error: 'Add a name or an email.' });
  if (email && !isEmail(email)) return res.status(400).json({ error: 'That email does not look right.' });
  j.contacts.push({ name, role: str(req.body?.role, 120), email, confidence: null, verify: null, source: 'manual', emailSource: email ? 'manual' : null, linkedin: linkedinUrl(req.body?.linkedin) });
  addActivity(j, `Contact added: ${name || email}`);
  markDirty();
  res.json({ job: j });
});

app.delete('/api/jobs/:id/contacts/:idx', requireRole('edit'), (req, res) => {
  const j = getJob(req, res); if (!j) return;
  const i = Number(req.params.idx);
  if (!(i >= 0 && i < j.contacts.length)) return res.status(404).json({ error: 'Contact not found.' });
  j.contacts.splice(i, 1);
  markDirty();
  res.json({ job: j });
});

// Hunter
function mergeContacts(j, found) {
  let added = 0;
  for (const c of found) {
    if (!c.email) continue;
    const existing = j.contacts.find((x) => x.email === c.email);
    if (existing) Object.assign(existing, { confidence: c.confidence ?? existing.confidence, verify: c.verify || existing.verify, role: existing.role || c.role, name: existing.name || c.name });
    else { j.contacts.push(c); added++; }
  }
  return added;
}

app.post('/api/jobs/:id/hunter/domain-search', requireRole('edit'), wrap(async (req, res) => {
  const j = getJob(req, res); if (!j) return;
  const domain = str(req.body?.domain || j.domain, 120).toLowerCase();
  const limit = Math.min(Math.max(Number(req.body?.limit) || 3, 1), 10);
  const r = await hunter.domainSearch({ domain, company: domain ? undefined : j.company, limit, department: str(req.body?.department, 40) || undefined });
  if (r.domain && !j.domain) j.domain = r.domain;
  const added = mergeContacts(j, r.contacts);
  addActivity(j, `Hunter: ${r.contacts.length} people found at ${r.domain || j.company}`);
  markDirty();
  res.json({ job: j, found: r.contacts.length, added });
}));

app.post('/api/jobs/:id/hunter/find', requireRole('edit'), wrap(async (req, res) => {
  const j = getJob(req, res); if (!j) return;
  const fullName = str(req.body?.fullName, 120);
  if (!fullName.includes(' ')) return res.status(400).json({ error: 'Type the full name (first and last).' });
  const domain = str(req.body?.domain || j.domain, 120).toLowerCase();
  const c = await hunter.findEmail({ domain, company: j.company, fullName });
  if (!c) return res.status(404).json({ error: `Hunter could not find an email for ${fullName}. No credit was used.` });
  if (c.domain && !j.domain) j.domain = c.domain;
  delete c.domain;
  mergeContacts(j, [c]);
  addActivity(j, `Hunter found ${c.email}`);
  markDirty();
  res.json({ job: j });
}));

app.post('/api/jobs/:id/hunter/verify', requireRole('edit'), wrap(async (req, res) => {
  const j = getJob(req, res); if (!j) return;
  const email = str(req.body?.email, 200).toLowerCase();
  const c = j.contacts.find((x) => x.email === email);
  if (!c) return res.status(404).json({ error: 'Contact not found.' });
  const r = await hunter.verifyEmail(email);
  c.verify = r.status; if (r.score != null) c.confidence = r.score;
  addActivity(j, `Hunter checked ${email}: ${r.status}`);
  markDirty();
  res.json({ job: j });
}));

// Find (by name) or check one contact's email with Hunter, using Job Desk's own key.
function contactDomain(j, c) {
  if (j.domain) return j.domain;
  const d = c.email && c.email.includes('@') ? c.email.split('@')[1] : '';
  return d && !/^(gmail|yahoo|outlook|hotmail|live|icloud)\./.test(d) ? d : '';
}

async function hunterFixContact(j, c, verifyOnly = false) {
  const name = (c.name || '').trim();
  if (name.includes(' ') && !(verifyOnly && c.email)) {
    const found = await hunter.findEmail({ domain: contactDomain(j, c), company: j.company, fullName: name });
    if (found) {
      const old = c.email;
      if (found.domain && !j.domain) j.domain = found.domain;
      Object.assign(c, { email: found.email, confidence: found.confidence, verify: found.verify, emailSource: 'hunter' });
      if (!c.role && found.role) c.role = found.role;
      if (old && old !== c.email) {
        c.previousEmail = old;
        if (j.draft && j.draft.to === old) j.draft.to = c.email;
        return { result: 'replaced', text: `Hunter found ${c.email} for ${name} (was ${old})` };
      }
      return { result: old ? 'confirmed' : 'found', text: old ? `Hunter confirmed ${c.email}` : `Hunter found ${c.email} for ${name}` };
    }
  }
  if (c.email) {
    const r = await hunter.verifyEmail(c.email);
    c.verify = r.status; if (r.score != null) c.confidence = r.score;
    return { result: 'verified', text: `Hunter checked ${c.email}: ${r.status}` };
  }
  return { result: 'not_found', text: `Hunter found no email for ${name || 'this contact'}` };
}

const needsCheck = (c) => !(c.emailSource === 'hunter' || c.verify === 'valid') && (c.email || (c.name || '').includes(' '));

app.post('/api/jobs/:id/contacts/:idx/hunter', requireRole('edit'), wrap(async (req, res) => {
  const j = getJob(req, res); if (!j) return;
  const c = j.contacts[Number(req.params.idx)];
  if (!c) return res.status(404).json({ error: 'Contact not found.' });
  const out = await hunterFixContact(j, c, req.query.mode === 'verify');
  addActivity(j, out.text);
  markDirty();
  res.json({ job: j, outcome: out });
}));

app.post('/api/jobs/:id/hunter/check-all', requireRole('edit'), wrap(async (req, res) => {
  const j = getJob(req, res); if (!j) return;
  const counts = { found: 0, replaced: 0, confirmed: 0, verified: 0, not_found: 0 };
  for (const c of j.contacts.filter(needsCheck)) {
    try { const o = await hunterFixContact(j, c); counts[o.result]++; addActivity(j, o.text); }
    catch (e) { if (e.status === 429 || /credit|quota|limit/i.test(e.message)) { counts.stopped = e.message; break; } throw e; }
  }
  markDirty();
  res.json({ job: j, counts });
}));

app.patch('/api/jobs/:id/contacts/:idx', requireRole('edit'), (req, res) => {
  const j = getJob(req, res); if (!j) return;
  const c = j.contacts[Number(req.params.idx)];
  if (!c) return res.status(404).json({ error: 'Contact not found.' });
  if ('email' in (req.body || {})) {
    const email = str(req.body.email, 200).toLowerCase();
    if (email && !isEmail(email)) return res.status(400).json({ error: 'That email does not look right.' });
    if (email !== c.email) {
      if (j.draft && j.draft.to === c.email) j.draft.to = email;
      c.previousEmail = c.email || c.previousEmail;
      Object.assign(c, { email, emailSource: email ? 'manual' : null, verify: null, confidence: null });
      addActivity(j, `Email for ${c.name || 'contact'} changed to ${email || '(none)'}`);
    }
  }
  if ('name' in (req.body || {})) c.name = str(req.body.name, 120);
  if ('role' in (req.body || {})) c.role = str(req.body.role, 120);
  if ('linkedin' in (req.body || {})) c.linkedin = linkedinUrl(req.body.linkedin);
  markDirty();
  res.json({ job: j });
});

// ---------------- Settings (owner only) ----------------
const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : d; };

app.get('/api/settings', requireRole('owner'), (req, res) => {
  const s = db.settings;
  res.json({
    settings: publicSettings(),
    owner: config.ownerEmail,
    users: db.users,
    sessions: db.sessions.map((x) => ({
      id: x.idHash.slice(0, 16), email: x.email, ua: x.ua, createdAt: x.createdAt,
      endsAt: x.createdAt + s.sessionHours * 3600 * 1000, current: x.idHash === req.user.idHash
    })),
    token: s.ingestTokenHash ? { last4: s.ingestTokenLast4, createdAt: s.ingestTokenCreatedAt } : null,
    mcp: s.mcpSecretHash ? { last4: s.mcpSecretLast4, createdAt: s.mcpCreatedAt } : null,
    mcpBase: (config.appUrl || `${req.protocol}://${req.get('host')}`) + '/mcp/',
    ingestUrl: (config.appUrl || `${req.protocol}://${req.get('host')}`) + '/api/ingest',
    ingestLog: db.ingestLog,
    codes: db.stats.codes,
    emailjsConfigured: emailjsConfigured(),
    storage: config.storage === 'github' ? `GitHub: ${config.github.repo} (branch ${config.github.branch})` : `Local file: ${config.localDataFile}`,
    blockedCount: db.blocked.length,
    appUrlSet: !!config.appUrl,
    githubStorage: config.storage === 'github',
    dataRepo: config.github.repo,
    wake: { mode: s.wakeMode, time: s.wakeTime, minutes: s.wakeMinutes, status: s.wakeStatus }
  });
});

app.patch('/api/settings', requireRole('owner'), (req, res) => {
  const b = req.body || {}; const s = db.settings;
  if ('sessionHours' in b) s.sessionHours = clamp(b.sessionHours, 1, 24 * 90, 48);
  if ('autoClearDays' in b) s.autoClearDays = clamp(b.autoClearDays, 1, 90, 10);
  if ('trashHours' in b) s.trashHours = clamp(b.trashHours, 1, 24 * 30, 48);
  if ('blockDays' in b) s.blockDays = clamp(b.blockDays, 0, 365, 30);
  if ('crossSiteMatch' in b) s.crossSiteMatch = !!b.crossSiteMatch;

  markDirty();
  res.json({ settings: publicSettings() });
});

app.post('/api/settings/users', requireRole('owner'), (req, res) => {
  const email = str(req.body?.email, 200).toLowerCase();
  const role = req.body?.role === 'edit' ? 'edit' : 'view';
  if (!isEmail(email)) return res.status(400).json({ error: 'Enter a valid email.' });
  if (email === config.ownerEmail) return res.status(400).json({ error: 'That is the owner email.' });
  const u = db.users.find((x) => x.email === email);
  if (u) u.role = role; else db.users.push({ email, role, addedAt: now() });
  markDirty();
  res.json({ users: db.users });
});

app.patch('/api/settings/users/:email', requireRole('owner'), (req, res) => {
  const u = db.users.find((x) => x.email === req.params.email.toLowerCase());
  if (!u) return res.status(404).json({ error: 'Not found.' });
  u.role = req.body?.role === 'edit' ? 'edit' : 'view';
  markDirty();
  res.json({ users: db.users });
});

app.delete('/api/settings/users/:email', requireRole('owner'), (req, res) => {
  const email = req.params.email.toLowerCase();
  db.users = db.users.filter((x) => x.email !== email);
  signOutEmail(email);
  markDirty();
  res.json({ users: db.users });
});

app.delete('/api/settings/sessions/:id', requireRole('owner'), (req, res) => {
  const s = db.sessions.find((x) => x.idHash.startsWith(req.params.id));
  if (s) signOut(s.idHash);
  res.json({ ok: true });
});

app.post('/api/settings/signout-all', requireRole('owner'), (req, res) => {
  signOutAll();
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.post('/api/settings/token', requireRole('owner'), (req, res) => {
  res.json({ token: newIngestToken() });
});

app.post('/api/settings/wake', requireRole('owner'), wrap(async (req, res) => {
  const b = req.body || {}; const s = db.settings;
  if (['off', 'window', 'always'].includes(b.mode)) s.wakeMode = b.mode;
  if (/^\d{1,2}:\d{2}$/.test(b.time || '')) s.wakeTime = b.time.padStart(5, '0');
  if (b.minutes != null) s.wakeMinutes = clamp(b.minutes, 15, 600, 60);
  if (b.tzOffset != null) s.wakeTzOffset = clamp(b.tzOffset, -720, 840, 330);
  s.keepAwake = s.wakeMode === 'always';
  markDirty();
  let status;
  try { status = await syncWakeWorkflow(); }
  catch (e) { status = s.wakeStatus = { ok: false, message: e.message, at: now() }; markDirty(); }
  res.json({ wake: { mode: s.wakeMode, time: s.wakeTime, minutes: s.wakeMinutes, status } });
}));

app.post('/api/settings/mcp', requireRole('owner'), (req, res) => {
  const base = (config.appUrl || `${req.protocol}://${req.get('host')}`) + '/mcp/';
  res.json({ url: base + newMcpSecret() });
});

app.delete('/api/settings/mcp', requireRole('owner'), (req, res) => {
  removeMcpSecret();
  res.json({ ok: true });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// ---------------- Front-end ----------------
const pub = path.join(__dirname, '..', 'public');
app.use(express.static(pub, { index: false, maxAge: config.isProd ? '1h' : 0 }));
app.get('*', (req, res) => res.sendFile(path.join(pub, 'index.html')));

// ---------------- Start ----------------
async function start() {
  const problems = configProblems();
  if (problems.length) console.warn('[setup] ' + problems.join(' | '));
  try {
    await loadDb();
    runCleanup();
    lastCleanup = now();
  } catch (e) {
    bootError = e.message;
    console.error('[store] could not load data:', e.message);
  }
  setInterval(() => { if (!bootError) runCleanup(); }, 60 * 60 * 1000).unref();
  startKeepAwake(() => !!bootError);
  if (!bootError && inWakeWindow()) console.log('[wake] started inside the daily wake window');
  const server = app.listen(config.port, () => console.log(`JobDesk running on port ${config.port} (storage: ${config.storage})`));
  const stop = async (sig) => {
    console.log(`[server] ${sig}: saving and shutting down`);
    server.close();
    await flush();
    process.exit(0);
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}

start();

