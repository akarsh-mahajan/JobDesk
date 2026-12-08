# Gemini scheduled task + Job Desk connector

Use this once Job Desk is added to Gemini as a custom app (README → "Connect Gemini directly").
Add the block below to your scheduled task, after your own search / Hunter / drafting steps.

---

USING JOB DESK (my job tracker, connected as an app):

1. As soon as you have the list of job openings, and BEFORE looking up any people or emails, call Job Desk's
   `check_jobs` tool with the title, company and direct link of every job. Drop every job where `isNew` is false:
   I already have it or removed it. Only continue with the new jobs, so no Hunter credits are spent on duplicates.

2. Do the people search, Hunter email lookups and email drafts only for the new jobs.

3. At the end, call Job Desk's `add_jobs` tool ONCE with all the new jobs. For each job send:
   - title, company, location, url (the direct posting link), source (Greenhouse, Lever, LinkedIn, company site…)
   - domain (company website, like acme.com)
   - description: the pay range you found and one line about the role
   - contacts: for each person: name, role, linkedin (their profile link, if found), email, emailSource, confidence (Hunter's score), and
     draft: { subject, body } with the email you wrote for that person.
     emailSource must be honest: "hunter" only if the Hunter tool returned that email, "website" if it was published
     online, "guessed" if you built it from a name pattern. If Hunter isn't working, leave email empty: Job Desk can
     find it with its own Hunter access. Always include the person's full name.

4. After `add_jobs`, reply with its summary line (how many were added and skipped) and a short list of the jobs.
   You don't need to repeat the full drafts in the chat.
