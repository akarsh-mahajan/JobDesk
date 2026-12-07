// Duplicate detection.
//  1) urlKey: a cleaned-up version of the job link. Tracking bits (?utm_..., ?trk=...)
//     are removed, and for well-known job sites only the job's own ID is kept, so
//     two different links to the same posting produce the same key.
//  2) fingerprint: company + title, normalised. Catches the same job posted on two sites.

const TRACKING_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
  'trk', 'trackingid', 'refid', 'ref', 'refs', 'src', 'source', 'from', 'gclid', 'fbclid',
  'mc_cid', 'mc_eid', 'lipi', 'origin', 'originalsubdomain', 'eboffset', 'trackingcode',
  'searchid', 'pagenum', 'geoid', 'f_tpr', 'f_e',
  'lici', 'xid', 'tk', 'from_jobview', 'vjs', 'campaign', 'ebp', 'ebc', 'mcid', 'jobsearchid'
]);

export function urlKey(raw) {
  if (!raw) return null;
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase().replace(/^www\.|^m\.|^in\.|^uk\./, '');
  const p = u.pathname.replace(/\/+$/, '');
  const q = u.searchParams;
  let m;

  // LinkedIn: /jobs/view/<id> or /jobs/view/<slug>-<id>, or ?currentJobId=<id>
  if (host.endsWith('linkedin.com')) {
    if ((m = p.match(/\/jobs\/view\/(?:[^/]*?-)?(\d{6,})/))) return `linkedin:${m[1]}`;
    if (q.get('currentJobId')) return `linkedin:${q.get('currentJobId')}`;
  }
  // Naukri: ...-<12 digit id>
  if (host.endsWith('naukri.com') && (m = p.match(/-(\d{9,})$/))) return `naukri:${m[1]}`;
  // Indeed: ?jk=<id>
  if (host.includes('indeed.') && q.get('jk')) return `indeed:${q.get('jk')}`;
  // Greenhouse
  if (q.get('gh_jid')) return `greenhouse:${q.get('gh_jid')}`;
  if (host.includes('greenhouse.io') && (m = p.match(/\/jobs\/(\d+)/))) return `greenhouse:${m[1]}`;
  // Lever: jobs.lever.co/<company>/<uuid>
  if (host === 'jobs.lever.co' && (m = p.match(/^\/([^/]+)\/([0-9a-f-]{36})/i))) return `lever:${m[2].toLowerCase()}`;
  // Ashby: jobs.ashbyhq.com/<company>/<uuid>
  if (host === 'jobs.ashbyhq.com' && (m = p.match(/^\/([^/]+)\/([0-9a-f-]{36})/i))) return `ashby:${m[2].toLowerCase()}`;
  // Wellfound / AngelList: /jobs/<id>-slug
  if ((host.endsWith('wellfound.com') || host.endsWith('angel.co')) && (m = p.match(/\/jobs\/(\d+)/))) return `wellfound:${m[1]}`;
  // Instahyre: /job-<id>-...
  if (host.endsWith('instahyre.com') && (m = p.match(/job-(\d+)/))) return `instahyre:${m[1]}`;
  // Foundit / Monster: ...-<id>
  if ((host.endsWith('foundit.in') || host.includes('monster')) && (m = p.match(/-(\d{6,})$/))) return `foundit:${m[1]}`;

  // Anything else: host + path + remaining (non-tracking) params, sorted.
  const keep = [];
  for (const [k, v] of q) if (!TRACKING_PARAMS.has(k.toLowerCase()) && !k.toLowerCase().startsWith('utm_')) keep.push(`${k.toLowerCase()}=${v}`);
  keep.sort();
  return `${host}${p.toLowerCase()}${keep.length ? '?' + keep.join('&') : ''}`;
}

const COMPANY_SUFFIX = /\b(private|pvt|limited|ltd|inc|llc|llp|corp|corporation|co|company|technologies|technology|tech|solutions|software|labs|india|global|group)\b/g;

function clean(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function fingerprint(company, title) {
  const c = clean(company).replace(COMPANY_SUFFIX, ' ').replace(/\s+/g, ' ').trim();
  const t = clean(title)
    .replace(/\bsr\b/g, 'senior')
    .replace(/\bjr\b/g, 'junior')
    .replace(/\bsde\b/g, 'software development engineer')
    .replace(/\bswe\b/g, 'software engineer')
    .replace(/\b(i{1,3}|iv|v)\b/g, (x) => ({ i: '1', ii: '2', iii: '3', iv: '4', v: '5' }[x]))
    .trim();
  if (!c || !t) return null;
  return `${c}|${t}`;
}
