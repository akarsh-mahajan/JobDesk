import { test } from 'node:test';
import assert from 'node:assert/strict';
import { urlKey, fingerprint } from '../server/dedupe.js';

test('LinkedIn links with tracking resolve to the same key', () => {
  const a = urlKey('https://www.linkedin.com/jobs/view/4012345678/?refId=abc&trackingId=xyz&trk=public_jobs');
  const b = urlKey('https://in.linkedin.com/jobs/view/senior-backend-engineer-at-acme-4012345678');
  const c = urlKey('https://www.linkedin.com/jobs/search/?currentJobId=4012345678&keywords=backend');
  assert.equal(a, 'linkedin:4012345678');
  assert.equal(b, a);
  assert.equal(c, a);
});

test('Greenhouse, Lever and Naukri ids', () => {
  assert.equal(urlKey('https://boards.greenhouse.io/acme/jobs/123456?gh_src=x'), 'greenhouse:123456');
  assert.equal(urlKey('https://acme.com/careers?gh_jid=123456'), 'greenhouse:123456');
  assert.equal(urlKey('https://jobs.lever.co/acme/1b2c3d4e-1111-2222-3333-444455556666/apply'), 'lever:1b2c3d4e-1111-2222-3333-444455556666');
  assert.equal(urlKey('https://www.naukri.com/job-listings-backend-engineer-acme-bengaluru-3-to-5-years-061224012345?src=jobsearchDesk'), 'naukri:061224012345');
});

test('generic links drop utm params but keep real ones', () => {
  assert.equal(urlKey('https://careers.acme.com/jobs/42/?utm_source=x&utm_medium=y'), 'careers.acme.com/jobs/42');
  assert.equal(urlKey('https://careers.acme.com/job?id=42&utm_source=x'), 'careers.acme.com/job?id=42');
  assert.equal(urlKey('not a url'), null);
});

test('fingerprint normalises company suffixes and title shorthands', () => {
  assert.equal(fingerprint('Acme Technologies Pvt. Ltd.', 'Sr. Backend Engineer'), fingerprint('ACME', 'Senior Backend Engineer'));
  assert.equal(fingerprint('Acme', 'SDE II'), fingerprint('Acme Inc', 'Software Development Engineer 2'));
  assert.notEqual(fingerprint('Acme', 'Backend Engineer'), fingerprint('Acme', 'Frontend Engineer'));
});

test('wake-up time converts to a UTC cron line', async () => {
  const { cronFor } = await import('../server/wake.js');
  assert.equal(cronFor('21:55', 330), '25 16 * * *');
  assert.equal(cronFor('03:00', 330), '30 21 * * *');
  assert.equal(cronFor('00:10', 330), '40 18 * * *');
});

test('wake window includes the minutes after the wake-up time, across midnight too', async () => {
  const { inWakeWindow } = await import('../server/wake.js');
  const { db } = await import('../server/store.js');
  Object.assign(db.settings, { wakeMode: 'window', wakeTime: '23:30', wakeMinutes: 60, wakeTzOffset: 330 });
  const ist = (h, m) => Date.UTC(2026, 11, 8, h, m) - 330 * 60000; // that wall-clock time in India
  assert.equal(inWakeWindow(ist(23, 45)), true);
  assert.equal(inWakeWindow(ist(0, 20)), true);
  assert.equal(inWakeWindow(ist(0, 35)), false);
  assert.equal(inWakeWindow(ist(23, 20)), false);
});
