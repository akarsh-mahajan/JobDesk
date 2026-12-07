// Keeps all app data in memory and saves it as ONE JSON file.
//  - STORAGE=github : the file lives in a GitHub repo (on its own branch), so it
//                     survives Render's free-tier restarts and sleeps.
//  - STORAGE=local  : a file on disk (for running on your own computer).
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';

export const DEFAULT_SETTINGS = {
  sessionHours: 48,
  autoClearDays: 10,
  trashHours: 48,
  blockDays: 30,
  crossSiteMatch: true,
  ingestTokenHash: null,
  ingestTokenLast4: null,
  ingestTokenCreatedAt: null,
  mcpSecretHash: null,
  mcpSecretLast4: null,
  mcpCreatedAt: null,
  keepAwake: false,          // old switch, kept so older data still loads (maps to wakeMode 'always')
  wakeMode: 'off',           // off | window | always
  wakeTime: '21:55',         // HH:MM, in the user's time zone
  wakeMinutes: 60,           // how long to stay awake after the wake-up time
  wakeTzOffset: 330,         // minutes east of UTC (India = +5:30)
  wakeStatus: null           // { ok, message, at }
};

function emptyDb() {
  return {
    version: 1,
    jobs: [],
    blocked: [],
    users: [],
    sessions: [],
    settings: { ...DEFAULT_SETTINGS },
    ingestLog: [],
    stats: { codes: { month: '', count: 0 } }
  };
}

export let db = emptyDb();

function normalize(raw) {
  const d = Object.assign(emptyDb(), raw || {});
  d.settings = Object.assign({ ...DEFAULT_SETTINGS }, d.settings || {});
  if (d.settings.keepAwake && d.settings.wakeMode === 'off') d.settings.wakeMode = 'always';
  // Repair drafts saved with literal "\n" instead of line breaks (sent that way by Gemini).
  const fix = (t) => (typeof t === 'string' && t.includes('\\n') ? t.replace(/\\r\\n|\\n|\\r/g, '\n').replace(/\\"/g, '"') : t);
  for (const j of d.jobs) {
    if (j.draft) { j.draft.body = fix(j.draft.body); j.draft.subject = fix(j.draft.subject); }
    for (const c of j.contacts || []) if (c.draft) { c.draft.body = fix(c.draft.body); c.draft.subject = fix(c.draft.subject); }
    j.description = fix(j.description);
  }
  for (const k of ['jobs', 'blocked', 'users', 'sessions', 'ingestLog']) if (!Array.isArray(d[k])) d[k] = [];
  if (!d.stats || !d.stats.codes) d.stats = { codes: { month: '', count: 0 } };
  return d;
}

// ---------------- GitHub backend ----------------
const GH = process.env.GITHUB_API_URL || 'https://api.github.com';
let ghSha = null;

export async function gh(method, url, body, accept = 'application/vnd.github+json') {
  const res = await fetch(GH + url, {
    method,
    headers: {
      Authorization: `Bearer ${config.github.token}`,
      Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'jobdesk',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  return res;
}

async function ensureBranch() {
  const { repo, branch } = config.github;
  const r = await gh('GET', `/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
  if (r.ok) return;
  if (r.status !== 404) throw new Error(`GitHub: cannot read branch (${r.status}) ${await r.text()}`);
  const repoRes = await gh('GET', `/repos/${repo}`);
  if (!repoRes.ok) throw new Error(`GitHub: cannot read repo ${repo} (${repoRes.status}). Check DATA_REPO and token access.`);
  const { default_branch } = await repoRes.json();
  const base = await gh('GET', `/repos/${repo}/git/ref/heads/${encodeURIComponent(default_branch)}`);
  if (!base.ok) throw new Error(`GitHub: repo has no commits yet? (${base.status})`);
  const { object } = await base.json();
  const c = await gh('POST', `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: object.sha });
  if (!c.ok && c.status !== 422) throw new Error(`GitHub: cannot create branch ${branch} (${c.status}) ${await c.text()}`);
  console.log(`[store] created branch "${branch}" in ${repo} for app data`);
}

async function ghLoad() {
  const { repo, branch, path: p } = config.github;
  await ensureBranch();
  const r = await gh('GET', `/repos/${repo}/contents/${p}?ref=${encodeURIComponent(branch)}`);
  if (r.status === 404) { ghSha = null; return null; }
  if (!r.ok) throw new Error(`GitHub: cannot read ${p} (${r.status}) ${await r.text()}`);
  const meta = await r.json();
  ghSha = meta.sha;
  let text;
  if (meta.content && meta.encoding === 'base64') {
    text = Buffer.from(meta.content, 'base64').toString('utf8');
  } else {
    const raw = await gh('GET', `/repos/${repo}/contents/${p}?ref=${encodeURIComponent(branch)}`, null, 'application/vnd.github.raw');
    text = await raw.text();
  }
  return JSON.parse(text);
}

async function ghSave(json) {
  const { repo, branch, path: p } = config.github;
  const body = {
    message: `jobdesk: update data ${new Date().toISOString()}`,
    content: Buffer.from(json, 'utf8').toString('base64'),
    branch,
    ...(ghSha ? { sha: ghSha } : {})
  };
  let r = await gh('PUT', `/repos/${repo}/contents/${p}`, body);
  if (r.status === 409 || r.status === 422) {
    // Our copy of the file's sha is stale. We are the only writer, so refresh it and write again.
    const cur = await gh('GET', `/repos/${repo}/contents/${p}?ref=${encodeURIComponent(branch)}`);
    if (cur.ok) { ghSha = (await cur.json()).sha; body.sha = ghSha; } else delete body.sha;
    r = await gh('PUT', `/repos/${repo}/contents/${p}`, body);
  }
  if (!r.ok) throw new Error(`GitHub: save failed (${r.status}) ${await r.text()}`);
  const out = await r.json();
  ghSha = out.content && out.content.sha;
}

// ---------------- Local backend ----------------
async function localLoad() {
  try {
    return JSON.parse(await fs.readFile(config.localDataFile, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}
async function localSave(json) {
  await fs.mkdir(path.dirname(config.localDataFile), { recursive: true });
  const tmp = config.localDataFile + '.tmp';
  await fs.writeFile(tmp, json);
  await fs.rename(tmp, config.localDataFile);
}

// ---------------- Public API ----------------
export async function loadDb() {
  const raw = config.storage === 'github' ? await ghLoad() : await localLoad();
  db = normalize(raw);
  console.log(`[store] loaded ${db.jobs.length} jobs from ${config.storage}`);
  if (!raw) await saveNow();
}

let timer = null;
let saving = null;
let dirty = false;
export let lastSaveError = null;

export function markDirty() {
  dirty = true;
  clearTimeout(timer);
  timer = setTimeout(() => { saveNow().catch(() => {}); }, 1500);
}

export async function saveNow() {
  clearTimeout(timer);
  if (saving) { await saving.catch(() => {}); if (!dirty) return; }
  dirty = false;
  const json = JSON.stringify(db, null, 1);
  saving = (config.storage === 'github' ? ghSave(json) : localSave(json))
    .then(() => { lastSaveError = null; })
    .catch((e) => {
      lastSaveError = e.message; dirty = true;
      console.error('[store] save failed, retrying in 30s:', e.message);
      clearTimeout(timer);
      timer = setTimeout(() => { saveNow().catch(() => {}); }, 30000);
      throw e;
    })
    .finally(() => { saving = null; });
  return saving;
}

export async function flush() {
  if (dirty || timer) await saveNow().catch(() => {});
  else if (saving) await saving.catch(() => {});
}
