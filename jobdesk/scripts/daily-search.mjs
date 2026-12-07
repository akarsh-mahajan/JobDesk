#!/usr/bin/env node
// Daily job search → Job Desk.
// 1. Asks Gemini (with Google Search) for fresh openings that match scripts/search-config.json
// 2. Optionally finds recruiter / hiring-manager emails with Hunter
// 3. Asks Gemini to write a short email draft for each job
// 4. Sends everything to your Job Desk app (POST /api/ingest with your API token)
//
// Env vars (set as GitHub Actions secrets, or export them locally):
//   GEMINI_API_KEY        required
//   JOBDESK_URL           required, e.g. https://jobdesk-xyz.onrender.com
//   JOBDESK_TOKEN         required, the API token from Job Desk → Settings
//   GEMINI_MODEL          optional, default below
//   HUNTER_API_KEY        optional
//   HUNTER_LOOKUPS        optional, max Hunter lookups per run (default 0 = off; each found email costs ~1 credit)
//   DRY_RUN=true          optional, print the jobs instead of sending them

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const MODEL = env.GEMINI_MODEL || 'gemini-3.5-flash';
const HUNTER_LOOKUPS = Number(env.HUNTER_LOOKUPS || 0);
const DRY = ['1', 'true', 'yes'].includes(String(env.DRY_RUN || '').toLowerCase());

function need(name) {
  if (!env[name]) { console.error(`Missing ${name}. See README → Daily job search.`); process.exit(1); }
  return env[name];
}

if (!env.GEMINI_API_KEY) {
  // Not set up yet: skip quietly instead of failing every day.
  console.log('GEMINI_API_KEY is not set, so the daily search is skipped. See README → Daily job search.');
  process.exit(0);
}
const GEMINI_KEY = env.GEMINI_API_KEY;
const APP_URL = DRY ? (env.JOBDESK_URL || '') : need('JOBDESK_URL').replace(/\/$/, '');
const TOKEN = DRY ? (env.JOBDESK_TOKEN || '') : need('JOBDESK_TOKEN');

const cfg = JSON.parse(await fs.readFile(path.join(__dirname, 'search-config.json'), 'utf8'));

// ---------------- Gemini ----------------
async function gemini(prompt, { search = false, json = false } = {}) {
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    ...(search ? { tools: [{ google_search: {} }] } : {}),
    ...(json && !search ? { generationConfig: { responseMimeType: 'application/json' } } : {})
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_KEY },
      body: JSON.stringify(body)
    });
    if (res.ok) {
      const data = await res.json();
      return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
    }
    const t = await res.text();
    console.warn(`Gemini error ${res.status} (attempt ${attempt}): ${t.slice(0, 300)}`);
    if (res.status === 404) throw new Error(`Model "${MODEL}" not found. Set GEMINI_MODEL to a current model name (see README).`);
    if (res.status < 500 && res.status !== 429) throw new Error(`Gemini error ${res.status}`);
    await new Promise((r) => setTimeout(r, attempt * 15000));
  }
  throw new Error('Gemini kept failing.');
}

function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  let raw = fenced ? fenced[1] : text;
  const start = raw.search(/[[{]/);
  if (start > 0) raw = raw.slice(start);
  try { return JSON.parse(raw.trim()); } catch {
    const end = Math.max(raw.lastIndexOf('}'), raw.lastIndexOf(']'));
    return JSON.parse(raw.slice(0, end + 1));
  }
}

async function searchJobs() {
  const prompt = `You are a job-search assistant. Use Google Search to find up to ${cfg.jobsPerRun} REAL, currently open job postings.

Looking for: ${cfg.roles.join(', ')}
Locations: ${cfg.locations.join(', ')}
Experience: ${cfg.experience}
Skills: ${cfg.skills.join(', ')}
Posted within the last ${cfg.postedWithinDays} days if possible.
Prefer these sources: ${cfg.preferredSites.join(', ')}.
${cfg.excludeCompanies.length ? `Do not include: ${cfg.excludeCompanies.join(', ')}.` : ''}

Rules:
- Only include a job if you found its posting in the search results. Never invent a job, a link or a person.
- "url" must be the direct link to the posting that you saw in the results.
- "domain" is the company's main website domain, like "acme.com".
- "contacts": recruiters, talent acquisition people or the hiring manager for this role, ONLY if their name appears in the results (for example a LinkedIn post "We're hiring"). Leave the list empty otherwise. Do not guess emails.

Reply with ONLY a JSON code block in exactly this shape:
\`\`\`json
{"jobs": [{"title": "", "company": "", "location": "", "url": "", "source": "LinkedIn", "domain": "", "postedAt": "", "summary": "one sentence", "contacts": [{"name": "", "role": ""}]}]}
\`\`\``;
  const text = await gemini(prompt, { search: true });
  const data = extractJson(text);
  const jobs = Array.isArray(data) ? data : data.jobs || [];
  return jobs.filter((j) => j && j.title && j.company);
}

// ---------------- Hunter ----------------
let hunterLeft = HUNTER_LOOKUPS;
async function hunter(pathname, params) {
  const qs = new URLSearchParams(params);
  const res = await fetch(`https://api.hunter.io/v2${pathname}?${qs}`, { headers: { 'X-API-KEY': env.HUNTER_API_KEY } });
  if (!res.ok) { console.warn(`Hunter ${pathname} ${res.status}`); return null; }
  return (await res.json()).data;
}

async function addEmails(job) {
  if (!env.HUNTER_API_KEY || hunterLeft <= 0 || !job.domain) return;
  const named = (job.contacts || []).filter((c) => c.name && c.name.includes(' ') && !c.email);
  for (const c of named.slice(0, 2)) {
    if (hunterLeft <= 0) return;
    hunterLeft--;
    const d = await hunter('/email-finder', { domain: job.domain, full_name: c.name });
    if (d?.email) { c.email = d.email; c.confidence = d.score; c.verify = d.verification?.status || null; }
  }
  if (!(job.contacts || []).some((c) => c.email) && hunterLeft > 0) {
    hunterLeft--;
    const d = await hunter('/domain-search', { domain: job.domain, department: 'hr', limit: 1 });
    const e = d?.emails?.[0];
    if (e) {
      job.contacts = job.contacts || [];
      job.contacts.push({ name: [e.first_name, e.last_name].filter(Boolean).join(' '), role: e.position || 'HR', email: e.value, confidence: e.confidence, verify: e.verification?.status || null, source: 'hunter' });
    }
  }
}

// ---------------- Drafts ----------------
async function writeDrafts(jobs) {
  if (!jobs.length) return;
  const me = cfg.me || {};
  const prompt = `Write a short cold email for each job below, from me to the contact (or to "Hiring team" if there is no contact name).
About me: ${me.name}. ${me.headline}. Highlights: ${(me.highlights || []).join('; ')}. Links: ${me.links}. Phone: ${me.phone}.
Style: ${cfg.emailStyle}
Use only facts given here. Sign off with my name, links and phone.

Jobs:
${jobs.map((j, i) => `${i}. ${j.title} at ${j.company} (${j.location}). ${j.summary || ''} Contact: ${(j.contacts || []).find((c) => c.email)?.name || (j.contacts || [])[0]?.name || 'none'}`).join('\n')}

Return JSON: {"drafts": [{"index": 0, "subject": "", "body": ""}]}`;
  try {
    const data = extractJson(await gemini(prompt, { json: true }));
    for (const d of data.drafts || []) {
      const j = jobs[d.index];
      if (j) j.draft = { to: (j.contacts || []).find((c) => c.email)?.email || '', subject: d.subject, body: d.body };
    }
  } catch (e) { console.warn('Could not write drafts:', e.message); }
}

// ---------------- Send to Job Desk ----------------
async function wakeApp() {
  // Render's free plan sleeps; the first request can take about a minute.
  for (let i = 0; i < 8; i++) {
    try {
      const r = await fetch(`${APP_URL}/healthz`, { signal: AbortSignal.timeout(30000) });
      if (r.ok) return;
    } catch { /* still waking */ }
    console.log('Waiting for the app to wake up…');
    await new Promise((r) => setTimeout(r, 10000));
  }
  throw new Error('The app did not wake up. Check JOBDESK_URL.');
}

async function send(jobs) {
  await wakeApp();
  const res = await fetch(`${APP_URL}/api/ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ jobs })
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Job Desk said ${res.status}: ${out.error || ''}`);
  return out;
}

// ---------------- Run ----------------
console.log(`Searching with ${MODEL}…`);
const jobs = await searchJobs();
console.log(`Gemini found ${jobs.length} jobs.`);
for (const j of jobs) {
  j.description = j.summary || '';
  await addEmails(j);
}
await writeDrafts(jobs);
if (DRY) {
  console.log(JSON.stringify({ jobs }, null, 2));
} else {
  const r = await send(jobs);
  console.log(`Sent: ${r.received} received · ${r.added} added · ${r.duplicates} duplicates · ${r.errors} errors`);
}
