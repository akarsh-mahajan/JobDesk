# Using your existing Gemini scheduled action (copy and paste)

Gemini's scheduled actions can only post their answer in the Gemini chat; they can't send it to
another app. If you want to keep using one, add the text below to the end of your scheduled
action's prompt. Each morning, copy the JSON block from the chat and paste it into
**Job Desk → Import JSON**. Duplicates are skipped automatically.

---

At the end of your answer, add ONE JSON code block in exactly this shape, with every job you found.
Use only real links you found. Leave a field as "" if you don't know it. Do not guess emails.

```json
{
  "jobs": [
    {
      "title": "Senior Backend Engineer",
      "company": "Acme",
      "location": "Bengaluru · Hybrid",
      "url": "https://direct-link-to-the-posting",
      "source": "LinkedIn",
      "domain": "acme.com",
      "contacts": [
        { "name": "Full Name", "role": "Recruiter", "email": "name@acme.com", "confidence": 90 }
      ],
      "draft": { "subject": "Email subject", "body": "Email body" }
    }
  ]
}
```
