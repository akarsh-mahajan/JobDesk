// "Fill from link": reads a job page and pulls out title, company and location.
// Uses the page's JobPosting data (JSON-LD) when present, else <title>/og: tags.
import dns from 'node:dns/promises';
import net from 'node:net';

function privateIp(ip) {
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    return l === '::1' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:127.') || l.startsWith('::ffff:10.') || l.startsWith('::ffff:192.168.');
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

function decode(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function meta(html, prop) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*>`, 'i');
  const tag = html.match(re);
  if (!tag) return '';
  const c = tag[0].match(/content=["']([^"']*)["']/i);
  return c ? decode(c[1]) : '';
}

function findJobPosting(node) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) { for (const n of node) { const r = findJobPosting(n); if (r) return r; } return null; }
  const t = node['@type'];
  if (t === 'JobPosting' || (Array.isArray(t) && t.includes('JobPosting'))) return node;
  if (node['@graph']) return findJobPosting(node['@graph']);
  return null;
}

function locationOf(jp) {
  const locs = Array.isArray(jp.jobLocation) ? jp.jobLocation : jp.jobLocation ? [jp.jobLocation] : [];
  const parts = locs.map((l) => {
    const a = l.address || {};
    return [a.addressLocality, a.addressRegion, a.addressCountry?.name || a.addressCountry].filter((x) => typeof x === 'string' && x).join(', ');
  }).filter(Boolean);
  let s = parts.slice(0, 2).join(' / ');
  if (jp.jobLocationType === 'TELECOMMUTE') s = s ? `${s} · Remote` : 'Remote';
  return s;
}

export async function fetchJobMeta(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { throw Object.assign(new Error('That is not a valid link.'), { status: 400 }); }
  if (!/^https?:$/.test(u.protocol)) throw Object.assign(new Error('Only http(s) links work.'), { status: 400 });
  const { address } = await dns.lookup(u.hostname).catch(() => ({ address: null }));
  if (!address || privateIp(address)) throw Object.assign(new Error('Cannot open that link.'), { status: 400 });

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  let html = '';
  try {
    const res = await fetch(u, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; JobDesk/1.0)', Accept: 'text/html' }
    });
    const reader = res.body.getReader();
    let total = 0;
    const chunks = [];
    while (total < 1_500_000) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); total += value.length;
    }
    ctrl.abort();
    html = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
  } catch (e) {
    if (!html) throw Object.assign(new Error('Could not open the page. Type the details instead.'), { status: 502 });
  } finally { clearTimeout(timer); }

  const out = { title: '', company: '', location: '', source: u.hostname.replace(/^www\./, '') };
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const jp = findJobPosting(JSON.parse(m[1].trim()));
      if (jp) {
        out.title = decode(jp.title || jp.name);
        const org = jp.hiringOrganization;
        out.company = decode(typeof org === 'string' ? org : org?.name);
        out.location = locationOf(jp);
        break;
      }
    } catch { /* ignore bad JSON-LD */ }
  }
  if (!out.title) {
    const og = meta(html, 'og:title');
    const t = og || decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
    out.title = t.split(/\s[|–—-]\s/)[0].slice(0, 200);
  }
  if (!out.company) out.company = meta(html, 'og:site_name');
  return out;
}
