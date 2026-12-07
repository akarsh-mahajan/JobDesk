// All configuration comes from environment variables (set them in Render → Environment).
// See README.md for what each one does.

function bool(v, def = false) {
  if (v === undefined || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
}

export const config = {
  port: Number(process.env.PORT || 3000),
  isProd: process.env.NODE_ENV === 'production',
  appUrl: (process.env.APP_URL || '').replace(/\/$/, ''),

  // Sign-in
  ownerEmail: (process.env.OWNER_EMAIL || '').trim().toLowerCase(),
  sessionSecret: process.env.SESSION_SECRET || '',

  // EmailJS (sends the 6-digit login codes)
  emailjs: {
    serviceId: process.env.EMAILJS_SERVICE_ID || '',
    templateId: process.env.EMAILJS_TEMPLATE_ID || '',
    publicKey: process.env.EMAILJS_PUBLIC_KEY || '',
    privateKey: process.env.EMAILJS_PRIVATE_KEY || ''
  },
  // Only for first-time setup / local use: print login codes to the server log
  // when EmailJS is not configured. Render logs are visible only to you.
  logCodes: bool(process.env.LOG_LOGIN_CODES, false),

  // Storage
  storage: (process.env.STORAGE || (process.env.GITHUB_TOKEN ? 'github' : 'local')).toLowerCase(),
  localDataFile: process.env.LOCAL_DATA_FILE || './data/jobdesk.json',
  github: {
    token: process.env.GITHUB_TOKEN || '',
    repo: process.env.DATA_REPO || '',            // "your-user/your-repo"
    branch: process.env.DATA_BRANCH || 'data',
    path: process.env.DATA_PATH || 'jobdesk.json'
  },

  // Hunter.io
  hunterKey: process.env.HUNTER_API_KEY || ''
};

export function configProblems() {
  const p = [];
  if (!config.ownerEmail) p.push('OWNER_EMAIL is not set');
  if (!config.sessionSecret || config.sessionSecret.length < 32) p.push('SESSION_SECRET must be set (32+ random characters)');
  if (config.storage === 'github') {
    if (!config.github.token) p.push('GITHUB_TOKEN is not set');
    if (!/^[^/]+\/[^/]+$/.test(config.github.repo)) p.push('DATA_REPO must look like "username/repo"');
  }
  return p;
}

export function emailjsConfigured() {
  const e = config.emailjs;
  return !!(e.serviceId && e.templateId && e.publicKey);
}
