// Email-code sign-in, sessions and permissions.
import crypto from 'node:crypto';
import { config, emailjsConfigured } from './config.js';
import { db, markDirty } from './store.js';
import { now, newId, sha256, safeEqual, isEmail, HOUR } from './util.js';

const COOKIE = 'jd_session';
const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const ROLE_RANK = { view: 1, edit: 2, owner: 3 };

// ---------- who is allowed ----------
export function roleFor(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return null;
  if (e === config.ownerEmail) return 'owner';
  const u = db.users.find((x) => x.email === e);
  return u ? (u.role === 'edit' ? 'edit' : 'view') : null;
}

// ---------- login codes ----------
const pending = new Map();      // email -> { hash, exp, attempts }
const sendLog = new Map();      // key -> [timestamps]

function rateOk(key, max, windowMs) {
  const t = now();
  const arr = (sendLog.get(key) || []).filter((x) => t - x < windowMs);
  if (arr.length >= max) { sendLog.set(key, arr); return false; }
  arr.push(t); sendLog.set(key, arr);
  return true;
}

async function sendCodeEmail(email, code) {
  const month = new Date().toISOString().slice(0, 7);
  if (db.stats.codes.month !== month) db.stats.codes = { month, count: 0 };

  if (!emailjsConfigured()) {
    if (config.logCodes) {
      console.log(`[auth] LOGIN CODE for ${email}: ${code}   (EmailJS not configured; LOG_LOGIN_CODES=true)`);
      return;
    }
    throw new Error('EmailJS is not configured');
  }
  const e = config.emailjs;
  const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      service_id: e.serviceId,
      template_id: e.templateId,
      user_id: e.publicKey,
      ...(e.privateKey ? { accessToken: e.privateKey } : {}),
      template_params: { to_email: email, code, minutes: '10', app_url: config.appUrl || '' }
    })
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`EmailJS error ${res.status}: ${t}`);
  }
  db.stats.codes.count++;
  markDirty();
}

export async function requestCode(emailRaw, ip) {
  const email = String(emailRaw || '').trim().toLowerCase();
  if (!isEmail(email)) return { status: 400, body: { error: 'Enter a valid email address.' } };
  if (!rateOk('ip:' + ip, 15, HOUR)) return { status: 429, body: { error: 'Too many attempts. Try again in an hour.' } };

  // Same answer whether or not the email is allowed, so nobody can probe which emails work.
  const generic = { status: 200, body: { ok: true, message: 'If this address is allowed, a code is on its way.' } };
  if (!roleFor(email)) { console.log(`[auth] code requested for non-allowed email ${email} (ignored)`); return generic; }
  const prev = pending.get(email);
  if (prev && now() - prev.sentAt < 30 * 1000) return { status: 429, body: { error: 'Wait 30 seconds before asking for another code.' } };
  if (!rateOk('email:' + email, 6, HOUR)) return { status: 429, body: { error: 'Too many codes requested. Try again in an hour.' } };

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  pending.set(email, { hash: sha256(email + ':' + code), exp: now() + CODE_TTL_MS, attempts: 0, sentAt: now() });
  try {
    await sendCodeEmail(email, code);
  } catch (err) {
    console.error('[auth] could not send code:', err.message);
    pending.delete(email);
    return { status: 502, body: { error: 'Could not send the email. Check the EmailJS settings (see README).' } };
  }
  return generic;
}

export function verifyCode(emailRaw, codeRaw, ua) {
  const email = String(emailRaw || '').trim().toLowerCase();
  const code = String(codeRaw || '').replace(/\D/g, '');
  const p = pending.get(email);
  if (!p || p.exp < now()) { pending.delete(email); return { error: 'That code has expired. Ask for a new one.' }; }
  if (p.attempts >= MAX_ATTEMPTS) { pending.delete(email); return { error: 'Too many wrong tries. Ask for a new code.' }; }
  p.attempts++;
  if (!safeEqual(p.hash, sha256(email + ':' + code))) {
    return { error: p.attempts >= MAX_ATTEMPTS ? 'Too many wrong tries. Ask for a new code.' : 'That code is not right.' };
  }
  pending.delete(email);
  if (!roleFor(email)) return { error: 'This email is no longer allowed.' };
  const sid = newId();
  db.sessions.push({ idHash: sha256(sid), email, createdAt: now(), ua: describeUa(ua) });
  markDirty();
  return { sid };
}

function describeUa(ua = '') {
  const b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const o = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return o ? `${b} on ${o}` : b;
}

// ---------- session cookie ----------
function sign(v) {
  return crypto.createHmac('sha256', config.sessionSecret).update(v).digest('base64url');
}

export function setSessionCookie(res, sid) {
  const maxAge = Math.round(db.settings.sessionHours * 3600);
  const parts = [`${COOKIE}=${sid}.${sign(sid)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
  if (config.isProd) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${config.isProd ? '; Secure' : ''}`);
}

function readCookie(req) {
  const h = req.headers.cookie || '';
  for (const part of h.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return null;
}

export function currentUser(req) {
  const raw = readCookie(req);
  if (!raw) return null;
  const i = raw.lastIndexOf('.');
  if (i < 1) return null;
  const sid = raw.slice(0, i);
  if (!safeEqual(raw.slice(i + 1), sign(sid))) return null;
  const idHash = sha256(sid);
  const s = db.sessions.find((x) => x.idHash === idHash);
  if (!s) return null;
  if (now() - s.createdAt > db.settings.sessionHours * HOUR) return null;
  const role = roleFor(s.email);
  if (!role) return null;
  return { email: s.email, role, idHash, createdAt: s.createdAt };
}

export function requireRole(min) {
  return (req, res, next) => {
    const u = currentUser(req);
    if (!u) return res.status(401).json({ error: 'Please sign in.' });
    if (ROLE_RANK[u.role] < ROLE_RANK[min]) return res.status(403).json({ error: 'You only have view access.' });
    // Basic CSRF protection: our own front-end always sends this header.
    if (req.method !== 'GET' && req.get('X-Requested-With') !== 'jobdesk') return res.status(400).json({ error: 'Bad request.' });
    req.user = u;
    next();
  };
}

export function signOut(idHash) {
  db.sessions = db.sessions.filter((s) => s.idHash !== idHash);
  markDirty();
}

export function signOutEmail(email) {
  db.sessions = db.sessions.filter((s) => s.email !== email);
  markDirty();
}

export function signOutAll() {
  db.sessions = [];
  markDirty();
}

// ---------- API token for pushing jobs ----------
export function newIngestToken() {
  const token = 'jd_' + crypto.randomBytes(24).toString('base64url');
  db.settings.ingestTokenHash = sha256(token);
  db.settings.ingestTokenLast4 = token.slice(-4);
  db.settings.ingestTokenCreatedAt = now();
  markDirty();
  return token;
}

export function checkIngestToken(req) {
  const h = req.get('Authorization') || '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  const token = m ? m[1].trim() : (req.get('X-Api-Key') || '').trim();
  if (!token || !db.settings.ingestTokenHash) return false;
  return safeEqual(sha256(token), db.settings.ingestTokenHash);
}

// ---------------- Secret link for the Gemini connector (MCP) ----------------
export function newMcpSecret() {
  const secret = crypto.randomBytes(24).toString('base64url');
  db.settings.mcpSecretHash = sha256(secret);
  db.settings.mcpSecretLast4 = secret.slice(-4);
  db.settings.mcpCreatedAt = now();
  markDirty();
  return secret;
}

export function checkMcpSecret(secret) {
  if (!secret || !db.settings.mcpSecretHash) return false;
  return safeEqual(sha256(secret), db.settings.mcpSecretHash);
}

export function removeMcpSecret() {
  db.settings.mcpSecretHash = null;
  db.settings.mcpSecretLast4 = null;
  db.settings.mcpCreatedAt = null;
  markDirty();
}
