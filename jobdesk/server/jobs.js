import { db, markDirty } from './store.js';
import { urlKey, fingerprint } from './dedupe.js';
import { now, newId, str, isEmail, addActivity, DAY, HOUR } from './util.js';

export const STATUSES = ['new', 'emailed', 'applied', 'process', 'closed', 'trash'];
export const VIAS = ['Recruiter', 'Referral', 'Direct'];
export const STAGES = ['oa', 'interview', 'offer'];
export const OUTCOMES = ['Rejected', 'Withdrew'];

function cleanContact(c) {
  if (!c || typeof c !== 'object') return null;
  const email = str(c.email || c.value, 200).toLowerCase();
  const name = str(c.name || [c.first_name, c.last_name].filter(Boolean).join(' '), 120);
  if (!name && !email) return null;
  let confidence = Number(c.confidence ?? c.score);
  if (!Number.isFinite(confidence)) confidence = null;
  return {
    name,
    role: str(c.role || c.title || c.position, 120),
    email: isEmail(email) ? email : '',
    confidence,
    verify: str(c.verify || c.verification?.status || '', 30) || null,
    source: str(c.source || 'pipeline', 30)
  };
}

function domainOf(job) {
  if (job.domain) return job.domain;
  const withEmail = (job.contacts || []).find((c) => c.email && !/@(gmail|yahoo|outlook|hotmail)\./.test(c.email));
  if (withEmail) return withEmail.email.split('@')[1];
  return '';
}

// Turns whatever the pipeline / import / form sent into a clean job record.
export function buildJob(input, sourceType) {
  const title = str(input.title || input.role || input.position, 200);
  const company = str(input.company || input.company_name || input.organization, 160);
  if (!title || !company) return { error: 'title and company are required' };
  const url = str(input.url || input.link || input.job_url || input.apply_url, 1000);
  const contactsIn = Array.isArray(input.contacts) ? input.contacts
    : Array.isArray(input.recruiters) ? input.recruiters
    : input.contact ? [input.contact] : [];
  const draftIn = input.draft || input.email_draft || input.emailDraft || null;
  const draft = draftIn && typeof draftIn === 'object'
    ? { to: str(draftIn.to, 200), subject: str(draftIn.subject, 300), body: str(draftIn.body || draftIn.text, 8000) }
    : typeof draftIn === 'string' ? { to: '', subject: '', body: str(draftIn, 8000) } : null;

  const job = {
    id: newId('j_'),
    createdAt: now(),
    updatedAt: now(),
    sourceType,                     // pipeline | import | manual
    title,
    company,
    location: str(input.location, 160),
    url,
    source: str(input.source || input.site || input.board, 60) || (sourceType === 'manual' ? 'Added by you' : ''),
    postedAt: str(input.postedAt || input.posted || input.date_posted, 60),
    description: str(input.description || input.summary, 4000),
    urlKey: urlKey(url),
    fp: fingerprint(company, title),
    altLinks: [],
    contacts: contactsIn.map(cleanContact).filter(Boolean).slice(0, 10),
    draft,
    status: 'new',
    starred: false,
    via: null,
    stage: null,
    round: null,
    stageDate: '',
    outcome: null,
    trashedAt: null,
    notes: str(input.notes, 4000),
    domain: str(input.domain, 120).toLowerCase(),
    activity: []
  };
  if (!job.domain) job.domain = domainOf(job);
  return { job };
}

// Applies the "Where are you with it?" choice from the Add job form.
export function applyInitialState(job, state) {
  switch (state) {
    case 'recruiter': case 'referral': case 'direct':
      job.status = 'applied'; job.via = state[0].toUpperCase() + state.slice(1); break;
    case 'oa': job.status = 'process'; job.stage = 'oa'; break;
    case 'interview': job.status = 'process'; job.stage = 'interview'; job.round = 1; break;
    case 'saved': default: job.starred = true; break;
  }
}

// ---------------- Ingest with duplicate check ----------------
export function ingestJobs(list, sourceType) {
  const s = db.settings;
  const t = now();
  const byKey = new Map();
  const byFp = new Map();
  for (const j of db.jobs) {
    if (j.urlKey) byKey.set(j.urlKey, j);
    for (const a of j.altLinks || []) if (a.urlKey) byKey.set(a.urlKey, j);
    if (j.fp && t - j.createdAt < s.autoClearDays * DAY) byFp.set(j.fp, j);
  }
  const blockedKeys = new Set(db.blocked.filter((b) => b.key).map((b) => b.key));
  const blockedFps = new Set(db.blocked.filter((b) => b.fp).map((b) => b.fp));

  const result = { received: list.length, added: 0, duplicates: 0, errors: 0, details: [] };
  for (const raw of list) {
    const { job, error } = buildJob(raw || {}, sourceType);
    if (error) { result.errors++; result.details.push({ title: raw?.title || null, result: 'error', reason: error }); continue; }

    let dupOf = null; let why = '';
    if (job.urlKey && byKey.has(job.urlKey)) { dupOf = byKey.get(job.urlKey); why = 'same link'; }
    else if (job.urlKey && blockedKeys.has(job.urlKey)) { why = 'removed earlier'; }
    else if (s.crossSiteMatch && job.fp && byFp.has(job.fp)) {
      dupOf = byFp.get(job.fp); why = 'same company and title';
      if (job.url && job.urlKey && dupOf.url !== job.url) {
        dupOf.altLinks = dupOf.altLinks || [];
        dupOf.altLinks.push({ url: job.url, source: job.source, urlKey: job.urlKey });
        byKey.set(job.urlKey, dupOf);
        addActivity(dupOf, `Also posted on ${job.source || 'another site'}`);
      }
    } else if (s.crossSiteMatch && job.fp && blockedFps.has(job.fp)) { why = 'removed earlier'; }

    if (why) {
      result.duplicates++;
      if (dupOf) dupOf.lastSeenAt = t;
      result.details.push({ title: job.title, company: job.company, result: 'duplicate', reason: why });
      continue;
    }
    addActivity(job, sourceType === 'pipeline' ? 'Added by the daily run' : sourceType === 'import' ? 'Imported' : 'Added by you');
    if (job.contacts.length) addActivity(job, `${job.contacts.length} contact${job.contacts.length > 1 ? 's' : ''} included`);
    db.jobs.unshift(job);
    if (job.urlKey) byKey.set(job.urlKey, job);
    if (job.fp) byFp.set(job.fp, job);
    result.added++;
    result.details.push({ id: job.id, title: job.title, company: job.company, result: 'added' });
  }
  markDirty();
  return result;
}

export function findDuplicate(job) {
  const s = db.settings;
  const t = now();
  for (const j of db.jobs) {
    if (job.urlKey && (j.urlKey === job.urlKey || (j.altLinks || []).some((a) => a.urlKey === job.urlKey))) return j;
    if (s.crossSiteMatch && job.fp && j.fp === job.fp && t - j.createdAt < s.autoClearDays * DAY) return j;
  }
  return null;
}

export function logIngest(entry) {
  db.ingestLog.unshift({ at: now(), ...entry });
  if (db.ingestLog.length > 30) db.ingestLog.length = 30;
  markDirty();
}

// ---------------- Cleanup ----------------
export function isKept(j) {
  return j.starred || j.sourceType === 'manual' || j.status !== 'new';
}

function block(j, t) {
  const until = t + db.settings.blockDays * DAY;
  db.blocked.push({ key: j.urlKey || null, fp: j.fp || null, until });
  for (const a of j.altLinks || []) if (a.urlKey) db.blocked.push({ key: a.urlKey, fp: null, until });
}

export function runCleanup() {
  const s = db.settings;
  const t = now();
  let removed = 0;
  db.jobs = db.jobs.filter((j) => {
    const trashExpired = j.status === 'trash' && j.trashedAt && t - j.trashedAt >= s.trashHours * HOUR;
    const untriagedExpired = j.status === 'new' && !isKept(j) && t - j.createdAt >= s.autoClearDays * DAY;
    if (trashExpired || untriagedExpired) { block(j, t); removed++; return false; }
    return true;
  });
  const before = db.blocked.length;
  db.blocked = db.blocked.filter((b) => b.until > t);
  const sessBefore = db.sessions.length;
  db.sessions = db.sessions.filter((x) => t - x.createdAt < s.sessionHours * HOUR);
  if (removed || before !== db.blocked.length || sessBefore !== db.sessions.length) markDirty();
  return removed;
}

// ---------------- Updates from the UI ----------------
export function applyUpdate(job, body) {
  const changes = [];
  if ('starred' in body) { job.starred = !!body.starred; changes.push(job.starred ? 'Starred' : 'Unstarred'); }
  if ('notes' in body) job.notes = str(body.notes, 4000);
  if ('draft' in body && body.draft && typeof body.draft === 'object') {
    job.draft = { to: str(body.draft.to, 200), subject: str(body.draft.subject, 300), body: str(body.draft.body, 8000) };
  }
  if ('stageDate' in body && !('action' in body)) { job.stageDate = str(body.stageDate, 80); if (job.stageDate) changes.push('Date updated'); }
  for (const k of ['title', 'company', 'location', 'url', 'domain']) {
    if (k in body) job[k] = str(body[k], k === 'url' ? 1000 : 200);
  }
  if ('url' in body || 'title' in body || 'company' in body) { job.urlKey = urlKey(job.url); job.fp = fingerprint(job.company, job.title); }

  if ('action' in body) {
    const a = body.action;
    switch (a) {
      case 'emailed': job.status = 'emailed'; changes.push('Marked email sent'); break;
      case 'unemailed': job.status = 'new'; changes.push('Unmarked email sent'); break;
      case 'applied': {
        const via = VIAS.includes(body.via) ? body.via : 'Direct';
        job.status = 'applied'; job.via = via; job.stage = null; job.round = null; job.outcome = null;
        changes.push(`Applied via ${via.toLowerCase()}`); break;
      }
      case 'oa': job.status = 'process'; job.stage = 'oa'; job.stageDate = str(body.stageDate, 80); changes.push('Online assessment'); break;
      case 'interview': {
        const prev = job.stage === 'interview' ? (job.round || 0) : 0;
        job.status = 'process'; job.stage = 'interview'; job.round = Number(body.round) || prev + 1; job.stageDate = str(body.stageDate, 80);
        changes.push(`Interview round ${job.round}`); break;
      }
      case 'offer': job.status = 'process'; job.stage = 'offer'; job.stageDate = str(body.stageDate, 80); changes.push('Offer'); break;
      case 'rejected': case 'withdrew':
        job.status = 'closed'; job.outcome = a === 'rejected' ? 'Rejected' : 'Withdrew'; changes.push(job.outcome); break;
      case 'reset': job.status = 'new'; job.via = null; job.stage = null; job.round = null; job.outcome = null; job.stageDate = ''; changes.push('Reset to not applied'); break;
      case 'remove': job.prevStatus = job.status; job.status = 'trash'; job.trashedAt = now(); changes.push('Removed'); break;
      case 'restore': job.status = job.prevStatus && job.prevStatus !== 'trash' ? job.prevStatus : 'new'; job.trashedAt = null; changes.push('Restored'); break;
      default: return { error: 'unknown action' };
    }
  }
  for (const c of changes) addActivity(job, c);
  job.updatedAt = now();
  markDirty();
  return { ok: true };
}

export function deleteJobNow(id) {
  const j = db.jobs.find((x) => x.id === id);
  if (!j) return false;
  block(j, now());
  db.jobs = db.jobs.filter((x) => x.id !== id);
  markDirty();
  return true;
}
