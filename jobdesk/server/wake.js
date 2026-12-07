// Daily wake-up for Render's free plan.
// A sleeping app can't wake itself, so Job Desk writes a tiny scheduled GitHub Actions workflow into
// your data repo (DATA_REPO). At the chosen time GitHub opens Job Desk's address, which wakes it.
// Job Desk then keeps itself awake (by visiting its own address every 10 minutes) for the chosen window.
import { config } from './config.js';
import { db, markDirty, gh } from './store.js';
import { now } from './util.js';

export const WORKFLOW_PATH = '.github/workflows/jobdesk-wake.yml';

function parseTime(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  if (!m) return null;
  const h = Number(m[1]); const min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}

// Local wake time → UTC cron line ("M H * * *").
export function cronFor(hhmm, tzOffset) {
  const local = parseTime(hhmm);
  const utc = (((local - tzOffset) % 1440) + 1440) % 1440;
  return `${utc % 60} ${Math.floor(utc / 60)} * * *`;
}

// Is "now" inside today's wake window (in the user's time zone)?
export function inWakeWindow(t = now()) {
  const s = db.settings;
  if (s.wakeMode !== 'window') return false;
  const start = parseTime(s.wakeTime);
  if (start == null) return false;
  const localMin = Math.floor(((t / 60000 + s.wakeTzOffset) % 1440 + 1440) % 1440);
  return ((localMin - start + 1440) % 1440) < s.wakeMinutes;
}

export function shouldStayAwake() {
  const m = db.settings.wakeMode;
  return m === 'always' || (m === 'window' && inWakeWindow());
}

function workflowYaml() {
  const s = db.settings;
  const url = `${config.appUrl}/healthz`;
  return `# Written by Job Desk (Settings → Wake up for Gemini). Edit it there, not here.
name: Wake Job Desk
on:
  schedule:
    - cron: '${cronFor(s.wakeTime, s.wakeTzOffset)}'   # ${s.wakeTime} your time
  workflow_dispatch: {}
jobs:
  wake:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - name: Open Job Desk so Render wakes it up
        run: curl -fsS --retry 6 --retry-delay 15 --retry-all-errors --max-time 90 "${url}"
`;
}

async function defaultBranch(repo) {
  const r = await gh('GET', `/repos/${repo}`);
  if (!r.ok) throw new Error(`Cannot read ${repo} (${r.status}).`);
  return (await r.json()).default_branch;
}

async function currentSha(repo, branch) {
  const r = await gh('GET', `/repos/${repo}/contents/${WORKFLOW_PATH}?ref=${encodeURIComponent(branch)}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Cannot read the wake-up file (${r.status}).`);
  return (await r.json()).sha;
}

function explain(status, text) {
  if (status === 403 || status === 404 || /workflow/i.test(text)) {
    return 'GitHub refused to save the wake-up job. Edit your GitHub token and add the permission "Workflows: Read and write" for the data repo (README → Wake up for Gemini).';
  }
  return `GitHub error ${status}: ${text.slice(0, 200)}`;
}

// Creates, updates or removes the workflow so it matches the settings.
export async function syncWakeWorkflow() {
  const s = db.settings;
  const set = (ok, message) => { s.wakeStatus = { ok, message, at: now() }; markDirty(); return s.wakeStatus; };
  const needWorkflow = s.wakeMode === 'window';

  if (config.storage !== 'github') {
    return set(!needWorkflow, needWorkflow ? 'The daily wake-up needs GitHub storage (STORAGE=github).' : 'Off');
  }
  if (needWorkflow && !config.appUrl) return set(false, 'Set APP_URL on Render first, so GitHub knows which address to open.');

  const repo = config.github.repo;
  const branch = await defaultBranch(repo);
  const sha = await currentSha(repo, branch);

  if (!needWorkflow) {
    if (sha) {
      const r = await gh('DELETE', `/repos/${repo}/contents/${WORKFLOW_PATH}`, { message: 'jobdesk: remove daily wake-up', sha, branch });
      if (!r.ok) return set(false, explain(r.status, await r.text()));
    }
    return set(true, s.wakeMode === 'always' ? 'Staying awake all the time.' : 'Off. Job Desk sleeps when nobody is using it.');
  }

  const body = {
    message: `jobdesk: daily wake-up at ${s.wakeTime}`,
    content: Buffer.from(workflowYaml(), 'utf8').toString('base64'),
    branch,
    ...(sha ? { sha } : {})
  };
  const r = await gh('PUT', `/repos/${repo}/contents/${WORKFLOW_PATH}`, body);
  if (!r.ok) return set(false, explain(r.status, await r.text()));
  return set(true, `GitHub will open Job Desk every day at ${s.wakeTime}. It then stays awake for ${s.wakeMinutes} minutes.`);
}

let lastWindowLog = 0;
export function startKeepAwake(isBroken) {
  setInterval(async () => {
    if (isBroken() || !config.appUrl || !shouldStayAwake()) return;
    if (db.settings.wakeMode === 'window' && now() - lastWindowLog > 3 * 3600 * 1000) {
      lastWindowLog = now();
      console.log(`[wake] inside the daily wake window (${db.settings.wakeTime} + ${db.settings.wakeMinutes} min), staying awake`);
    }
    try { await fetch(config.appUrl + '/healthz', { signal: AbortSignal.timeout(20000) }); }
    catch (e) { console.warn('[wake] self-visit failed:', e.message); }
  }, 10 * 60 * 1000).unref();
}
