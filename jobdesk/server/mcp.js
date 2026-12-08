// MCP server so the Gemini app (Settings → Connected Apps → Custom apps) can talk to Job Desk.
// Transport: Streamable HTTP, stateless, plain JSON responses (no streaming needed).
// Address: POST /mcp/<secret>   (the secret is created in Job Desk → Settings)
import { checkMcpSecret } from './auth.js';
import { checkJobs, ingestJobs, logIngest, runCleanup } from './jobs.js';

const SUPPORTED = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_JOBS = 100;

const contactSchema = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'Full name' },
    role: { type: 'string', description: 'e.g. Technical Recruiter, Engineering Manager' },
    linkedin: { type: 'string', description: "The person's LinkedIn profile URL, if you found it" },
    email: { type: 'string', description: 'Email address, or empty if none was found. Job Desk can look it up with Hunter later.' },
    emailSource: {
      type: 'string',
      enum: ['hunter', 'website', 'guessed'],
      description: "How you got the email: 'hunter' if the Hunter tool returned it, 'website' if it was published online, 'guessed' if you built it from a name pattern. Be honest: guessed emails are shown to the user as unverified so they can check them."
    },
    confidence: { type: 'number', description: 'Hunter score or confidence, 0-100' },
    draft: {
      type: 'object',
      description: 'The cold email written for this person',
      properties: { subject: { type: 'string' }, body: { type: 'string' } }
    }
  }
};

const jobSchema = {
  type: 'object',
  required: ['title', 'company'],
  properties: {
    title: { type: 'string', description: 'Job title' },
    company: { type: 'string', description: 'Company name' },
    url: { type: 'string', description: 'Direct link to the job posting' },
    location: { type: 'string' },
    source: { type: 'string', description: 'Where it was found, e.g. LinkedIn, Greenhouse, Lever, company site' },
    domain: { type: 'string', description: "Company website domain, e.g. acme.com" },
    description: { type: 'string', description: 'Pay range if known, and one line about the role' },
    postedAt: { type: 'string', description: 'When it was posted, if known' },
    contacts: { type: 'array', items: contactSchema }
  }
};

const TOOLS = [
  {
    name: 'check_jobs',
    title: 'Check which jobs are new',
    description:
      "Checks job openings against the user's Job Desk BEFORE you look up emails or write drafts. " +
      'Returns isNew=true for jobs the user does not have yet. Skip jobs with isNew=false: the user already has them or removed them, ' +
      'so do not spend Hunter lookups on them. Send title, company and url for each job.',
    inputSchema: {
      type: 'object',
      required: ['jobs'],
      properties: {
        jobs: {
          type: 'array',
          maxItems: MAX_JOBS,
          items: { type: 'object', required: ['title', 'company'], properties: { title: { type: 'string' }, company: { type: 'string' }, url: { type: 'string' } } }
        }
      }
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'add_jobs',
    title: 'Add jobs to Job Desk',
    description:
      "Saves job openings into the user's Job Desk, where they appear under Today. Include every contact you found, " +
      "each with their email and emailSource (say 'guessed' if Hunter did not return it), and the cold email you wrote for them in contacts[].draft. " +
      'If Hunter is not working, still send every contact with their name and draft: Job Desk can find the emails with its own Hunter access. ' +
      'Duplicates are skipped automatically, so it is safe to send everything. Call this once at the end with all jobs.',
    inputSchema: {
      type: 'object',
      required: ['jobs'],
      properties: { jobs: { type: 'array', maxItems: MAX_JOBS, items: jobSchema } }
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }
];

function ok(id, result) { return { jsonrpc: '2.0', id, result }; }
function err(id, code, message) { return { jsonrpc: '2.0', id: id ?? null, error: { code, message } }; }
function toolResult(data, isError = false) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 1) }], structuredContent: data, isError };
}

function callTool(name, args) {
  const jobs = args && Array.isArray(args.jobs) ? args.jobs : null;
  if (!jobs) return toolResult({ error: 'Send {"jobs": [...]}' }, true);
  if (jobs.length > MAX_JOBS) return toolResult({ error: `At most ${MAX_JOBS} jobs per call.` }, true);

  if (name === 'check_jobs') {
    const results = checkJobs(jobs);
    const fresh = results.filter((r) => r.isNew).length;
    console.log(`[connector] check_jobs: ${jobs.length} checked, ${fresh} new`);
    return toolResult({ summary: `${fresh} new, ${results.length - fresh} already in Job Desk (skip those).`, results });
  }
  if (name === 'add_jobs') {
    runCleanup();
    const r = ingestJobs(jobs, 'pipeline', 'Added by Gemini');
    logIngest({ ok: true, via: 'Gemini', received: r.received, added: r.added, duplicates: r.duplicates, errors: r.errors });
    console.log(`[connector] add_jobs: ${r.received} received, ${r.added} added, ${r.duplicates} duplicates, ${r.errors} errors`);
    return toolResult({
      summary: `Saved to Job Desk: ${r.added} added, ${r.duplicates} duplicates skipped${r.errors ? `, ${r.errors} skipped for missing title or company` : ''}.`,
      ...r
    });
  }
  return null;
}

function handle(msg) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return err(msg?.id, -32600, 'Invalid request');
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;

  switch (method) {
    case 'initialize': {
      const asked = params?.protocolVersion;
      console.log(`[connector] ${params?.clientInfo?.name || 'a client'} connected`);
      return ok(id, {
        protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'jobdesk', title: 'Job Desk', version: '1.1.0' },
        instructions:
          "Job Desk is the user's job-search tracker. When searching for jobs: first call check_jobs and drop jobs that are not new, " +
          'then look up emails and write drafts only for the new ones, then call add_jobs once with everything.'
      });
    }
    case 'ping': return isNotification ? null : ok(id, {});
    case 'tools/list': return ok(id, { tools: TOOLS });
    case 'tools/call': {
      const r = callTool(params?.name, params?.arguments || {});
      return r ? ok(id, r) : err(id, -32602, `Unknown tool: ${params?.name}`);
    }
    case 'resources/list': return ok(id, { resources: [] });
    case 'prompts/list': return ok(id, { prompts: [] });
    default:
      if (isNotification || method.startsWith('notifications/')) return null;
      return err(id, -32601, `Method not found: ${method}`);
  }
}

export function mountMcp(app) {
  app.post('/mcp/:secret', (req, res) => {
    if (!checkMcpSecret(req.params.secret)) { console.warn('[connector] call with an unknown or old connector link (regenerated?)'); return res.status(404).json(err(null, -32001, 'Unknown connector link. Create one in Job Desk → Settings.')); }
    const body = req.body;
    if (Array.isArray(body)) {
      const out = body.map(handle).filter(Boolean);
      return out.length ? res.json(out) : res.status(202).end();
    }
    if (body?.method === 'tools/call') console.log(`[connector] tool call: ${body.params?.name}`);
    const out = handle(body);
    if (!out) return res.status(202).end();
    res.json(out);
  });
  // No server-to-client stream is offered.
  app.get('/mcp/:secret', (req, res) => res.status(405).set('Allow', 'POST').end());
  app.delete('/mcp/:secret', (req, res) => res.status(405).set('Allow', 'POST').end());
}
