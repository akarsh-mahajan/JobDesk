// Hunter.io API calls. The key stays on the server.
import { config } from './config.js';

const BASE = process.env.HUNTER_BASE_URL || 'https://api.hunter.io/v2';
let lastAccount = null;

async function call(path, params) {
  if (!config.hunterKey) throw Object.assign(new Error('Hunter is not set up (HUNTER_API_KEY is missing).'), { status: 400 });
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const res = await fetch(`${BASE}${path}?${qs}`, { headers: { 'X-API-KEY': config.hunterKey } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json?.errors?.[0]?.details || json?.errors?.[0]?.id || `Hunter error ${res.status}`;
    throw Object.assign(new Error(msg), { status: res.status === 429 ? 429 : 502 });
  }
  return json.data;
}

// Remaining credits, read defensively because Hunter has changed this shape over time.
export async function account(force = false) {
  if (!config.hunterKey) return { configured: false };
  if (!force && lastAccount && Date.now() - lastAccount.at < 5 * 60 * 1000) return lastAccount.value;
  try {
    const d = await call('/account', {});
    const r = d.requests || {};
    const pick = r.credits || r.searches || {};
    const value = {
      configured: true,
      plan: d.plan_name || '',
      used: typeof pick.used === 'number' ? pick.used : null,
      available: typeof pick.available === 'number' ? pick.available : null,
      resetDate: d.reset_date || ''
    };
    lastAccount = { at: Date.now(), value };
    return value;
  } catch (e) {
    return { configured: true, error: e.message };
  }
}

export function invalidateAccount() { lastAccount = null; }

export async function domainSearch({ domain, company, limit = 3, department }) {
  const d = await call('/domain-search', { domain, company: domain ? undefined : company, limit, department });
  invalidateAccount();
  return {
    domain: d.domain || domain || '',
    contacts: (d.emails || []).map((e) => ({
      name: [e.first_name, e.last_name].filter(Boolean).join(' '),
      role: e.position || e.department || '',
      email: e.value,
      confidence: e.confidence ?? null,
      verify: e.verification?.status || null,
      source: 'hunter'
    }))
  };
}

export async function findEmail({ domain, company, fullName }) {
  const d = await call('/email-finder', { domain, company: domain ? undefined : company, full_name: fullName });
  invalidateAccount();
  if (!d || !d.email) return null;
  return {
    name: [d.first_name, d.last_name].filter(Boolean).join(' ') || fullName,
    role: d.position || '',
    email: d.email,
    confidence: d.score ?? null,
    verify: d.verification?.status || null,
    source: 'hunter',
    domain: d.domain || domain || ''
  };
}

export async function verifyEmail(email) {
  const d = await call('/email-verifier', { email });
  invalidateAccount();
  return { status: d.status || d.result || 'unknown', score: d.score ?? null };
}
