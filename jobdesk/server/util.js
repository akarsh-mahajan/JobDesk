import crypto from 'node:crypto';

export const now = () => Date.now();
export const HOUR = 3600 * 1000;
export const DAY = 24 * HOUR;

export function newId(prefix = '') {
  return prefix + crypto.randomBytes(9).toString('base64url');
}

export function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex');
}

export function safeEqual(a, b) {
  const A = Buffer.from(String(a));
  const B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

export function str(v, max = 500) {
  if (v === undefined || v === null) return '';
  return String(v).trim().slice(0, max);
}

export function isEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || ''));
}

export function addActivity(job, text) {
  job.activity = job.activity || [];
  job.activity.unshift({ at: now(), text });
  if (job.activity.length > 40) job.activity.length = 40;
}
