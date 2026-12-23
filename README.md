# Lead Desk

Lead Desk collects enquiries from the contact forms on client websites, lists them for the sales and accounts teams, and emails the sales head a summary of the previous day's leads every morning.

This repository contains minimal, targeted fixes, regression tests, and incident write-ups for the six reported production issues (Marketing Mojito — Software Developer Intern Assignment).

## Summary of Fixes

| # | Reported Problem | Root Cause | Fix & Files Changed |
|---|---|---|---|
| **1** | Late-night leads missing from next morning's summary | `digestWindow()` built `start` without a timezone offset while `end` used `+05:30`. On UTC servers (such as AWS Lambda without `TZ` set), `start` evaluated to `05:30 AM IST`, dropping leads received between `00:00` and `05:30 AM IST`. | Added the explicit `+05:30` offset to `start` (`new Date(\`${ymd}T00:00:00.000+05:30\`)`) in `server/lib/digest.js`. |
| **2** | "Leads today" counter drops back to zero on the live site | `leadsToday` and `counterDay` were stored in in-memory variables, resetting on Lambda cold starts or across concurrent instances (and only rolling over when a new lead arrived). | Removed the in-memory state and updated `GET /api/stats` in `server/app.js` to count leads directly from SQLite within the current IST day window (`todayWindowIST`). |
| **3** | Leads list takes several seconds to load | N+1 query pattern in `GET /api/leads`: each lead triggered 2 extra queries (`owner_name` and `notes_count`)—801 sequential queries (~8 s for 400 leads at ~10 ms/query). | Replaced the per-lead loop in `server/app.js` with a single query using `LEFT JOIN users`, `LEFT JOIN notes`, and `GROUP BY leads.id`. |
| **4** | Sales manager can see Accounts team leads | `leadScope()` grouped `manager` with `admin` (`1 = 1`), and `GET /api/leads/:id` and `POST /api/leads/:id/notes` did not apply `leadScope()`. | Scoped `manager` to `leads.team = ?` in `server/lib/access.js` and enforced `leadScope()` on `GET /api/leads/:id` and `POST /api/leads/:id/notes` in `server/app.js` (returning `404` for out-of-scope leads). |
| **5** | Notes show up empty after the latest migration | `003_notes_content.sql` ran `UPDATE notes SET content = body WHERE content IS NOT NULL`, which updated zero rows because the newly added `content` column defaulted to `NULL`. | Left `003_notes_content.sql` untouched (already applied in production) and added `server/migrations/004_backfill_notes_content.sql` (`UPDATE notes SET content = body WHERE content IS NULL`). Also switched `GET /api/leads/:id` in `server/app.js` to `COALESCE(notes.content, notes.body) AS text`. |
| **6** | Duplicate leads and thank-you emails sent twice | `POST /api/leads` sent the email before inserting and had no uniqueness constraint on `submission_id`. The form also kept the `Send` button enabled while submitting. | Added partial unique index `idx_leads_submission_id` in `server/migrations/005_unique_submission_id.sql`, switched `POST /api/leads` in `server/app.js` to `INSERT OR IGNORE` before sending email (returning `200` with the existing ID and skipping email on duplicates), and disabled the submit button while submitting in `web/src/EnquiryForm.jsx`. |

## Requirements

- Node.js 22.13 or later (uses the built-in `node:sqlite` module)
- npm

No accounts, API keys, or paid services are needed.

## Setup

```bash
npm install
npm run seed      # creates data/lead-desk.db with sample users and leads (runs migrations automatically)
```

If you already have an existing database with migrations `001`–`003` applied, run pending migrations (`004` and `005`):

```bash
npm run migrate
```

Run the API and the web app in two terminals:

```bash
npm run server    # API on http://localhost:4000
npm run web       # web app on http://localhost:5173
```

Build the frontend for production:

```bash
npm run build
```

Run the tests:

```bash
npm test
```

> **Note (Windows / Node.js v22):** If `node --test test/` fails to resolve the `test/` directory on Windows, run:
> ```bash
> node --test test/leads.test.js test/incidents.test.js
> ```

## Verification

Regression tests for all six incidents live in `test/incidents.test.js` (alongside the four existing tests in `test/leads.test.js`):

- **Incident 1:** Runs `digestWindow()` inside a `TZ=UTC` subprocess to assert exact IST day boundaries and confirms a `01:00 AM IST` lead appears in `/api/internal/digest`.
- **Incident 2:** Posts a lead to one app instance and reads `/api/stats` from a second independent app instance sharing the same database.
- **Incident 3:** Seeds 50 leads and asserts `GET /api/leads` executes at most 2 database queries (auth + list) while returning accurate `owner_name` and `notes_count`.
- **Incident 4:** Verifies a sales manager only sees sales leads in the list and receives `404` when reading or adding notes to an accounts lead.
- **Incident 5:** Applies migrations `001`–`003`, inserts a `body`-only note, runs `migrate(db)`, and checks that `notes.content` is backfilled and returned by `GET /api/leads/:id`.
- **Incident 6:** Fires two concurrent `POST /api/leads` requests with the same `submission_id` and asserts only 1 lead and 1 outbox email are created.

Verified locally on Node.js v22.23.1:
- **Tests:** 10 passed, 0 failed (`test/leads.test.js` + `test/incidents.test.js`)
- **Migrations:** `001`–`005` applied cleanly via `npm run migrate`
- **Build:** Production bundle built with Vite (`npm run build`)

## Using the app

There is no login screen. Pick a user from the "Signed in as" menu at the top; the web app sends that user's id in the `x-user-id` header.

| User | Role | Team |
|---|---|---|
| Asha Rao | admin | sales |
| Ravi Menon | manager | sales |
| Meera Shah | manager | accounts |
| Kabir Singh | member | sales |
| Neha Iyer | member | accounts |

The "Enquiry form" page is the same form that is embedded on client websites.

Emails are not really sent. They are written to the `outbox` table, so you can see them with any SQLite viewer or with:

```bash
node -e "const {DatabaseSync}=require('node:sqlite');console.table(new DatabaseSync('data/lead-desk.db').prepare('select * from outbox order by id desc limit 10').all())"
```

## Project layout

```
server/
  app.js                                     routes
  db.js                                      database connection and migration runner
  migrate.js                                 applies pending migrations (npm run migrate)
  seed.js                                    sample data
  lib/access.js                              who can see which leads
  lib/digest.js                              daily lead summary
  lib/mailer.js                              email sending
  migrations/
    001_init.sql
    002_notes.sql
    003_notes_content.sql
    004_backfill_notes_content.sql           backfills notes.content from notes.body
    005_unique_submission_id.sql             partial unique index on leads(submission_id)
web/src/                                     React app
test/
  helpers.js                                 test server and user helpers
  leads.test.js                              existing tests
  incidents.test.js                          regression tests for all 6 reported bugs
INCIDENTS.md                                 root-cause analysis and fix write-ups
TRANSCRIPT.md                                unedited AI chat transcript
```

## Documentation

- **`INCIDENTS.md`:** Detailed write-up for each of the six incidents—how each was found, root cause, fix, and verification test.
- **`TRANSCRIPT.md`:** Unedited AI chat transcript / share link used while working on the assignment.

## Database changes

Add a new numbered file to `server/migrations/`. The runner records each applied file in `schema_migrations` and never runs it again, so a migration that has already run in production must not be edited. Migrations `001`–`003` remain unchanged; `004` and `005` were added as forward-only migrations.

## Production

- The API runs on AWS Lambda in the Mumbai region (ap-south-1), so the server clock is in IST (note: Lambda defaults to UTC unless `TZ` is explicitly configured, which is why `digest.js` and `app.js` now use explicit `+05:30` offsets).
- Lambda runs several copies of the API at the same time and routes each request to any of them. Copies that sit idle are frozen and later shut down.
- The database is a hosted SQLite service. Every query is a network round trip of about 10 ms.
- A scheduler calls `POST /api/internal/digest` every day at 9:00 AM IST.
- The enquiry form is embedded on several client websites. Mobile users on slow connections often tap Send more than once.
- Migrations `001` to `003` have all been applied in production; `004` and `005` should be applied on deploy via `npm run migrate`.
