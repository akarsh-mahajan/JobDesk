# Job Desk

A small personal web app for your job search. It does five things:

- **Collects jobs.** Every morning a scheduled job finds openings and sends them to the app (or you paste or add them yourself).
- **Lets you sort them.** Star, mark **Email sent**, mark **Applied** (via recruiter, referral or direct), move to **Online assessment → Interview (round 1, 2…) → Offer**, or close as **Rejected / Withdrew**.
- **Cleans up after itself.** Untriaged jobs disappear after 10 days. Removed jobs are deleted after 48 hours. Anything you starred, emailed, applied to or added yourself is kept.
- **Skips duplicates.** A job you already have, or one you removed earlier, is never added twice. This works even when the link has different tracking bits, or the same job is posted on another site.
- **Finds and writes to people.** It shows recruiter and hiring-manager contacts, each with their own email draft, finds more with Hunter.io, and opens a filled-in Gmail draft.
- **Works with the Gemini app.** Add Job Desk to Gemini as a custom app (connector). Your scheduled task can then skip jobs you already have and save new ones straight into Job Desk.

Sign-in is a 6-digit code sent to your email. Only emails you allow can sign in.

It runs on **Render's free plan** with **no database**. All data is one JSON file that the app saves to a branch of your GitHub repo.

---

## Contents

1. [How the pieces fit](#1-how-the-pieces-fit)
2. [Put the code on GitHub](#2-put-the-code-on-github)
3. [Create a GitHub token (for saving data)](#3-create-a-github-token-for-saving-data)
4. [Set up EmailJS (for login codes)](#4-set-up-emailjs-for-login-codes)
5. [Deploy on Render](#5-deploy-on-render)
6. [First sign-in and API token](#6-first-sign-in-and-api-token)
7. [Getting jobs in every day](#7-getting-jobs-in-every-day) (including **Connect Gemini directly**)
8. [Hunter.io](#8-hunterio)
9. [All environment variables](#9-all-environment-variables)
10. [The push API (for your own scripts)](#10-the-push-api-for-your-own-scripts)
11. [How cleanup and duplicates work](#11-how-cleanup-and-duplicates-work)
12. [Run it on your own computer](#12-run-it-on-your-own-computer)
13. [Troubleshooting](#13-troubleshooting)

---

## 1. How the pieces fit

```
 GitHub Action (daily, optional)          Your browser
 Gemini + Google Search → jobs            (Job Desk web app)
 Hunter → emails (optional)                      │
 Gemini → email drafts                           │  sign in with email code
          │                                      │
          │  POST /api/ingest  (API token)       ▼
          └──────────────────────────►  Render web service (free)
                                         Node.js + Express
                                                 │
                                                 │ saves jobdesk.json
                                                 ▼
                                   Your GitHub repo, branch "data"
```

Why GitHub for data? Render's free web services **lose any file written to disk** whenever they restart or go to sleep, which happens after 15 minutes without visitors. So the app keeps everything in memory and saves it to a file in your repo after each change. When it starts again, it reads the file back. Data lives on a separate branch (`data`), so saving never triggers a new deploy.

---

## 2. Put the code on GitHub

1. On GitHub, click **New repository**. Name it, for example `jobdesk`.
   **Make it Private.** The data file holds names and emails of recruiters.
2. Upload the contents of this zip (not the zip itself), so that `package.json` sits at the top level of the repo:
   - **Easiest:** on the empty repo page click **uploading an existing file**, drag in all the files and folders, then **Commit changes**.
   - **Or with git:**
     ```bash
     cd jobdesk
     git init && git add . && git commit -m "Job Desk"
     git branch -M main
     git remote add origin https://github.com/<you>/jobdesk.git
     git push -u origin main
     ```
3. **Check that `.github/workflows/daily-search.yml` made it in.** On macOS and Windows, folders that start with a dot are hidden and sometimes get left out of a drag-and-drop. If it's missing: **Add file → Create new file**, type `.github/workflows/daily-search.yml` as the name, and paste in the file's contents.

---

## 3. Create a GitHub token (for saving data)

The app needs permission to write its data file to your repo.

1. GitHub → your avatar → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. **Token name:** `jobdesk-data`. **Expiration:** as long as you're comfortable with (when it expires, make a new one and update it on Render).
3. **Repository access:** *Only select repositories* → pick your `jobdesk` repo.
4. **Permissions → Repository permissions → Contents: Read and write.** If you want the daily wake-up (see "Wake up for Gemini" below), also add **Workflows: Read and write**.
5. **Generate token** and copy it (it starts with `github_pat_`). You'll paste it into Render as `GITHUB_TOKEN`.

The app creates the `data` branch and the `jobdesk.json` file the first time it starts.

---

## 4. Set up EmailJS (for login codes)

Render's free plan blocks the normal email ports, so the app sends login codes through EmailJS's web API instead. Their free plan allows 200 emails a month. Signing in every 48 hours uses about 15.

1. Sign up at **emailjs.com**.
2. **Email Services → Add New Service → Gmail.** Connect your Gmail account. Copy the **Service ID** (like `service_ab12cd3`).
3. **Email Templates → Create New Template.** Set it up like this:
   - **To Email:** `{{to_email}}`  ← important, this is how the app picks the recipient
   - **Subject:** `Your Job Desk code: {{code}}`
   - **Content:**
     ```
     Your Job Desk sign-in code is {{code}}

     It works for {{minutes}} minutes. If you didn't ask for it, ignore this email.
     {{app_url}}
     ```
   Save, and copy the **Template ID** (like `template_xy98zw`).
4. **Account → General (or API Keys):** copy the **Public Key** and the **Private Key**.
5. **Account → Security:** if there's an option to **allow the API for non-browser applications**, turn it on. The app calls EmailJS from the server, not from a browser. If sending fails with a 403 error, this setting is the usual cause.

**First-time shortcut:** if you want to try the app before EmailJS is ready, set `LOG_LOGIN_CODES=true` on Render. Login codes are then printed in Render's **Logs** tab, which only you can see. Remove it once EmailJS works.

---

## 5. Deploy on Render

1. Sign in at **render.com** with GitHub. Click **New + → Web Service** and pick your `jobdesk` repo.
2. Fill in:
   | Field | Value |
   |---|---|
   | Branch | `main` |
   | Runtime / Language | Node |
   | Build Command | `npm install` |
   | Start Command | `npm start` |
   | Instance Type | **Free** |
3. **Environment Variables:** add these (full list in [section 9](#9-all-environment-variables)):
   | Key | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `OWNER_EMAIL` | `akarshmahajan23@gmail.com` |
   | `SESSION_SECRET` | a long random string. Click **Generate** if Render offers it, or run `openssl rand -base64 48` |
   | `STORAGE` | `github` |
   | `GITHUB_TOKEN` | the `github_pat_…` token from step 3 |
   | `DATA_REPO` | `your-github-username/jobdesk` |
   | `EMAILJS_SERVICE_ID` | from step 4 |
   | `EMAILJS_TEMPLATE_ID` | from step 4 |
   | `EMAILJS_PUBLIC_KEY` | from step 4 |
   | `EMAILJS_PRIVATE_KEY` | from step 4 |
   | `HUNTER_API_KEY` | optional, see [section 8](#8-hunterio) |
4. Under **Advanced**, set **Health Check Path** to `/healthz`.
5. Click **Create Web Service**. The first build takes a few minutes.
6. When it's live, copy your address (like `https://jobdesk-ab12.onrender.com`). Add one more environment variable, **`APP_URL`** = that address, then save. Render redeploys automatically.

> There's also a `render.yaml` in the repo. If you prefer, use **New + → Blueprint** and Render reads the settings from it. It still asks you to paste the secret values.

**About the free plan:** the app goes to sleep after 15 minutes without visitors. To have it awake when Gemini runs, see **Wake up for Gemini** in section 7. The next visit takes about a minute while it wakes, then it's quick again. Your data is safe because it was saved to GitHub before it slept.

---

## 6. First sign-in and API token

1. Open your Render address. Enter `akarshmahajan23@gmail.com` and press **Send code**. Enter the 6-digit code from your inbox.
2. Go to **Settings**:
   - **People who can sign in:** add a friend's email as **Can view** (look only) or **Can edit** (can change jobs and use Hunter, but not settings). Remove them any time; they're signed out right away.
   - **Keep people signed in for:** 48 hours by default. Change it here; it applies to devices already signed in too.
   - **API token:** click **Create token** and copy it. It's shown only once. If you lose it, click **Regenerate**; the old one stops working right away.

---

## 7. Getting jobs in every day

Pick one. You can switch later.

### Connect Gemini directly (best if you use the Gemini app)

The Gemini app can use "custom apps" (MCP connectors), the same way you may have connected Hunter. Job Desk includes one, with two tools for Gemini:
- **`check_jobs`:** Gemini sends the jobs it found, and Job Desk says which are new. Gemini skips the rest, so **no Hunter credits are spent on jobs you already have or removed**.
- **`add_jobs`:** Gemini saves the new jobs straight into **Today**, with every contact, email and per-person draft. No copy and paste.

Setup:
1. Job Desk → **Settings → Connect Gemini directly → Create connector link**. Copy the link (it's shown once).
2. On a computer, open **gemini.google.com → Settings → Connected Apps**. Under **Custom apps**, click **Add a custom app**, paste the link, press **Next**. No sign-in is needed. (Custom apps need a personal Google account with Gemini Apps activity on.)
3. Add the text from `integrations/gemini-connector-prompt.md` to your scheduled task.
4. Run the task once by hand. In Job Desk, **Settings → Recent pushes** shows a row marked **Gemini**, and the jobs appear under **Today**.

#### Wake up for Gemini

Render's free plan puts Job Desk to sleep after 15 minutes without visitors, and waking takes about a minute, so Gemini's first call can time out. A sleeping app can't wake itself, so Job Desk can add a small scheduled GitHub job to your data repo that opens Job Desk every day at a time you choose. Job Desk then stays awake for a window (30 minutes to 3 hours).

1. Edit your GitHub token (section 3) and add **Workflows: Read and write** for the data repo. Without it GitHub refuses, and Settings tells you so.
2. Job Desk → **Settings → Wake up for Gemini** → **Wake up every day at a set time**. Pick the time (your local time) and how long to stay awake, then **Save wake-up**.
3. It writes `.github/workflows/jobdesk-wake.yml` to your data repo's main branch. To test it now: data repo → **Actions → Wake Job Desk → Run workflow**.

GitHub sometimes starts scheduled jobs a few minutes late, so set the wake-up about 15 minutes before your Gemini task. Each run takes a few seconds of GitHub Actions time (private repos get a free monthly allowance). Choosing **Sleep normally** removes the file again. There's also **Stay awake all the time**, which uses about 720–744 of Render's 750 free hours a month, so use it only if Job Desk is your only free web service on Render.

Anyone with the connector link can **add** jobs, but can't read your list or sign in. If it leaks, click **Regenerate** (the old link stops working) and update it in Gemini, or **Turn off**.

### Option A: the included GitHub Action

A free scheduled job on GitHub runs every morning. It asks Gemini (with Google Search) for new openings, optionally finds emails with Hunter, asks Gemini to write a short email draft for each, and sends them to the app.

1. **Get a Gemini API key:** go to **aistudio.google.com → Get API key → Create API key**. Check the current free limits and search-grounding pricing on that site.
2. **Describe what you want:** edit `scripts/search-config.json` in your repo (roles, locations, experience, skills, how many jobs, and your name, highlights and links for the email drafts).
3. **Add secrets:** repo → **Settings → Secrets and variables → Actions → New repository secret**:
   | Secret | Value |
   |---|---|
   | `GEMINI_API_KEY` | from step 1 |
   | `JOBDESK_URL` | your Render address, like `https://jobdesk-ab12.onrender.com` |
   | `JOBDESK_TOKEN` | the API token from Job Desk → Settings |
   | `HUNTER_API_KEY` | optional |
4. **Optional variables** (same page, **Variables** tab):
   - `HUNTER_LOOKUPS`: how many Hunter lookups each run may use (default `0` = off). Each email found costs about 1 credit, so leave it at 0 on Hunter's free plan and look emails up from the app instead.
   - `GEMINI_MODEL`: the model to use (default `gemini-3.5-flash`). If the run fails with "model not found", set this to a current Flash model from AI Studio's model list.
5. **Test it:** repo → **Actions → Daily job search → Run workflow**. Open the run to see the log, then check **Today** in the app.

It runs at **9:00 AM India time** (03:30 UTC). To change that, edit the `cron` line in `.github/workflows/daily-search.yml`. Cron times are UTC.

**Before relying on it:** an AI search can sometimes return a wrong or stale link. Click **View posting** before you apply. The prompt tells Gemini to use only links it actually found, and not to guess emails.

### Option B: Gemini scheduled action with copy and paste (no connector)

Gemini's scheduled actions can only reply in the Gemini chat; they can't send data to another app. If you'd rather keep yours:

1. Add the text from `integrations/gemini-chat-prompt.md` to the end of your scheduled action's prompt. It makes Gemini finish with a JSON block.
2. Each morning, copy that JSON block from the chat. In Job Desk, click **Import JSON**, paste it, and click **Import**. Duplicates are skipped.

### Option C: Google Sheet bridge

If Gemini (for example Gemini Spark) can add rows to a Google Sheet for you, `integrations/google-apps-script.js` sends new rows to the app every hour. Setup steps are at the top of that file.

---

## 8. Hunter.io

1. Sign up at **hunter.io** → **API** (in your account menu) → copy your API key.
2. Add it on Render as `HUNTER_API_KEY` (and as a GitHub secret if you want the daily run to use it).

In the app, open any job. The **People** panel offers:
- **Find email:** type a person's full name. Uses about 1 credit if found; nothing if not found.
- **List people at this company:** pick a department (HR, Engineering…) and how many (1, 3 or 5). About 1 credit per email found.
- **Verify:** checks whether an email is real. About 0.5 credit.

Every contact's email has a label: **Verified**, **Hunter**, **Guessed** (Gemini built it from a name pattern), **Unchecked**, or **Invalid**. On a job's page:
- **Fix with Hunter / Find with Hunter** looks up that person's real email by their name and replaces a wrong one (the old one is shown as "Was …").
- **Check all with Hunter** does that for every unchecked contact on the job.
- **Edit email** lets you type one in yourself.

Your remaining credits show at the top of the board. Hunter's free plan has 50 credits a month, so it's best to look people up only for jobs you actually want.

---

## 9. All environment variables

**Render (web app)**

| Variable | Required | What it does |
|---|---|---|
| `OWNER_EMAIL` | yes | Your email. Always allowed; can't be removed in the app. |
| `SESSION_SECRET` | yes | Random string, 32+ characters. Signs the login cookie. Changing it signs everyone out. |
| `APP_URL` | recommended | Your Render address. Used in the login email and the Settings page. |
| `NODE_ENV` | recommended | `production` (makes the login cookie HTTPS-only). |
| `STORAGE` | yes on Render | `github` (Render) or `local` (your own computer). |
| `GITHUB_TOKEN` | with github storage | Fine-grained token with Contents read/write on the data repo. |
| `DATA_REPO` | with github storage | `username/repo` where data is saved. Can be the same repo as the code. |
| `DATA_BRANCH` | no | Branch for data. Default `data`. Keep it different from the branch Render deploys. |
| `DATA_PATH` | no | File name. Default `jobdesk.json`. |
| `EMAILJS_SERVICE_ID` | yes | EmailJS service. |
| `EMAILJS_TEMPLATE_ID` | yes | EmailJS template (its To Email must be `{{to_email}}`). |
| `EMAILJS_PUBLIC_KEY` | yes | EmailJS public key. |
| `EMAILJS_PRIVATE_KEY` | recommended | EmailJS private key. |
| `LOG_LOGIN_CODES` | no | `true` prints login codes to the server log when EmailJS isn't set up. For setup only. |
| `HUNTER_API_KEY` | no | Turns on the Hunter buttons. |
| `LOCAL_DATA_FILE` | no | With `STORAGE=local`: where to save. Default `./data/jobdesk.json`. |

**GitHub Actions (daily search)**

| Name | Kind | What it does |
|---|---|---|
| `GEMINI_API_KEY` | secret | Required for the daily search. If it's missing, the run just skips. |
| `JOBDESK_URL` | secret | Your Render address. |
| `JOBDESK_TOKEN` | secret | API token from Settings. |
| `HUNTER_API_KEY` | secret | Optional. |
| `HUNTER_LOOKUPS` | variable | Max Hunter lookups per run. Default 0. |
| `GEMINI_MODEL` | variable | Gemini model name. Default `gemini-3.5-flash`. |

---

## 10. The push API (for your own scripts)

```
POST {APP_URL}/api/ingest
Authorization: Bearer <API token>
Content-Type: application/json

{
  "jobs": [
    {
      "title": "Senior Backend Engineer",          // required
      "company": "Acme",                            // required
      "location": "Bengaluru · Hybrid",
      "url": "https://www.linkedin.com/jobs/view/1234567890",
      "source": "LinkedIn",
      "domain": "acme.com",                         // helps Hunter
      "postedAt": "2026-12-06",
      "description": "One or two sentences",
      "contacts": [
        { "name": "Priya R", "role": "Recruiter", "email": "priya@acme.com", "confidence": 92 }
      ],
      "draft": { "to": "priya@acme.com", "subject": "…", "body": "…" }
    }
  ]
}
```

Reply: `{ "received": 3, "added": 2, "duplicates": 1, "errors": 0, "details": [ … ] }`.
Up to 300 jobs per request. `GET /api/ingest` with the same header just checks that the token works. Every push, including rejected ones, shows under **Settings → Recent pushes**.

---

## 11. How cleanup and duplicates work

**Cleanup** runs when the app starts, on every push, and hourly while it's awake:
- A job you haven't touched (not starred, emailed, applied, in process, closed, or added by you) is deleted **10 days** after it arrived.
- A removed job is deleted **48 hours** after you removed it. Until then, **Removed** shows it with **Restore** and **Delete now**.
- Both times can be changed in **Settings → Duplicates & cleanup**.

**Duplicates.** Each incoming job is checked against every job in the app, removed ones included:
- **Same link:** links are cleaned first. Tracking bits like `?utm_source=` and `?trk=` are dropped, and for LinkedIn, Naukri, Indeed, Greenhouse, Lever, Ashby, Wellfound and Instahyre only the job's own ID is kept.
- **Same company and title within 10 days** (can be turned off): catches the same job on two sites. The second link is added to the existing job as "Also on …".
- **Blocked list:** when a job is cleaned up or deleted, its link and company/title are remembered for **30 days**, so it doesn't come back the next morning.

**Adding a job yourself:** **Add job** on the board. Paste the link and click **Fill from link** to read the role and company from the page (works on most careers pages; LinkedIn usually hides them). Then choose where you are with it: Applied (recruiter, referral, direct), Online assessment, Interviewing, or Not applied yet. The job goes straight into that section and is never auto-cleared.

---

## 12. Run it on your own computer

Needs Node.js 20 or newer.

```bash
npm install
cp .env.example .env      # then edit: set STORAGE=local and LOG_LOGIN_CODES=true to start
node --env-file=.env server/index.js
# open http://localhost:3000
```

Run the duplicate-check tests with `npm test`. Try the daily search without sending anything with `GEMINI_API_KEY=… DRY_RUN=true node scripts/daily-search.mjs`.

---

## 13. Troubleshooting

| What you see | What to do |
|---|---|
| Login page says **Setup not finished** | It lists the missing variables. Add them on Render → Environment. |
| "Could not send the email" | Check the four `EMAILJS_*` values, that the template's **To Email** is `{{to_email}}`, and the non-browser API setting (section 4). Render → Logs shows EmailJS's exact error. |
| No code arrives, no error | Only allowed emails get a code (on purpose, the screen looks the same either way). Check the spelling, and your spam folder. |
| "The app could not load its data" | The GitHub token or `DATA_REPO` is wrong, the token expired, or it lacks **Contents: Read and write** on that repo. |
| Banner "Saving to storage failed" | Same as above. Your changes are held in memory and retried every 30 seconds, but they're lost if the app sleeps before a save works. |
| Everyone got signed out | `SESSION_SECRET` changed, or the session length ran out. Sign in again. |
| Daily run fails with **401** | `JOBDESK_TOKEN` doesn't match. Regenerate the token in Settings and update the GitHub secret. |
| Daily run fails with **model not found** | Set the `GEMINI_MODEL` variable to a current model name from AI Studio. |
| Daily run says the app didn't wake up | Check `JOBDESK_URL` (no trailing `/api/...`). Open the address in a browser to confirm it's up. |
| Hunter says "unavailable" | Check `HUNTER_API_KEY`, and that you have credits left this month. |

**Security notes:**
- Keep the repo **private**.
- Codes expire after 10 minutes and allow 5 tries. Code requests are rate-limited.
- Only a hash of the API token and session IDs is stored.
- Every change is a commit on the `data` branch, so you can look back at or restore an older version of your data from GitHub's history.
