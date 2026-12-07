/**
 * OPTIONAL: Google Sheet → Job Desk bridge.
 *
 * Use this if Gemini (for example Gemini Spark) can add rows to a Google Sheet for you.
 * The script sends new rows to Job Desk once an hour and marks them as sent.
 *
 * Sheet layout (row 1 = headers, exactly these names, any order):
 *   title | company | location | url | source | domain | contact_name | contact_role | contact_email | draft_subject | draft_body | sent
 *
 * Setup:
 *   1. In the Sheet: Extensions → Apps Script. Paste this file.
 *   2. Project Settings → Script properties → add:
 *        JOBDESK_URL   = https://your-app.onrender.com
 *        JOBDESK_TOKEN = the API token from Job Desk → Settings
 *   3. Run `sendNewRows` once by hand and allow the permissions.
 *   4. Triggers (clock icon) → Add trigger → sendNewRows → Time-driven → Hour timer → Every hour.
 */
function sendNewRows() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('JOBDESK_URL');
  const token = props.getProperty('JOBDESK_TOKEN');
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return;
  const head = values[0].map((h) => String(h).trim().toLowerCase());
  const col = (name) => head.indexOf(name);
  const sentCol = col('sent');
  if (sentCol < 0) throw new Error('Add a "sent" column header.');

  const jobs = [];
  const rows = [];
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    if (row[sentCol] || !row[col('title')] || !row[col('company')]) continue;
    const get = (n) => (col(n) >= 0 ? String(row[col(n)] || '').trim() : '');
    jobs.push({
      title: get('title'), company: get('company'), location: get('location'), url: get('url'),
      source: get('source'), domain: get('domain'),
      contacts: get('contact_name') || get('contact_email') ? [{ name: get('contact_name'), role: get('contact_role'), email: get('contact_email') }] : [],
      draft: get('draft_body') ? { subject: get('draft_subject'), body: get('draft_body') } : null
    });
    rows.push(r + 1);
  }
  if (!jobs.length) return;

  // Wake the app first (Render free plan sleeps).
  try { UrlFetchApp.fetch(url + '/healthz', { muteHttpExceptions: true }); } catch (e) { Utilities.sleep(30000); }

  const res = UrlFetchApp.fetch(url + '/api/ingest', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify({ jobs: jobs }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error('Job Desk said ' + res.getResponseCode() + ': ' + res.getContentText());
  const stamp = new Date().toISOString();
  rows.forEach((r) => sheet.getRange(r, sentCol + 1).setValue(stamp));
}
