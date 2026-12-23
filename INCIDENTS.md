# Incident Report

## 1. Late-night leads missing from next morning's summary
- **How I found it:** Checked `server/lib/digest.js` and compared how `digestWindow()` builds `start` and `end` against the production setup described in `README.md`.
- **Root cause:** `start` was built as `new Date(`${ymd}T00:00:00`)` with no timezone offset, while `end` explicitly included `+05:30`. Although the README assumes AWS Lambda in `ap-south-1` uses IST, Lambda runs in UTC by default unless `TZ` is explicitly set—so `start` evaluated to `00:00:00Z` (`05:30 AM IST`), dropping every lead received between `00:00` and `05:30 AM IST`.
- **Fix:** Added the explicit `+05:30` offset to `start` (`new Date(`${ymd}T00:00:00.000+05:30`)`) in `server/lib/digest.js`.
- **Verification:** Added `incident 1` in `test/incidents.test.js`, which runs `digestWindow()` in a subprocess with `TZ=UTC` to verify exact IST UTC boundaries and checks that a `01:00 AM IST` lead appears in `/api/internal/digest`.

## 2. "Leads today" counter drops back to zero on the live site
- **How I found it:** Inspected `GET /api/stats` and `POST /api/leads` in `server/app.js` alongside the production note stating AWS Lambda runs multiple concurrent copies and shuts down idle ones.
- **Root cause:** `leadsToday` and `counterDay` were stored in in-memory JavaScript variables. Whenever requests hit a different or freshly cold-started Lambda instance, the counter reset to `0` (and it also only reset when a new lead was posted rather than on read).
- **Fix:** Removed the in-memory counter variables and updated `GET /api/stats` to count rows directly from SQLite within the current IST day window (`todayWindowIST`).
- **Verification:** Added `incident 2` in `test/incidents.test.js`, which creates a lead on one app instance and verifies a second independent app instance sharing the same database reports `leadsToday: 1`.

## 3. Leads list takes several seconds to load
- **How I found it:** Reviewed `GET /api/leads` in `server/app.js` alongside the production note that each hosted SQLite query takes ~10 ms over the network.
- **Root cause:** N+1 query pattern. After fetching all leads, the route looped over each lead and ran two separate queries (`users` for `owner_name` and `notes` for `notes_count`). With 400 leads, that executed 801 sequential queries (~8 seconds).
- **Fix:** Replaced the per-lead loop with a single SQL query using `LEFT JOIN users`, `LEFT JOIN notes`, and `GROUP BY leads.id`.
- **Verification:** Added `incident 3` in `test/incidents.test.js`, seeding 50 leads and verifying `GET /api/leads` runs at most 2 queries total (auth + list) while returning accurate `owner_name` and `notes_count` values.

## 4. Sales manager can see leads belonging to the Accounts team
- **How I found it:** Audited `server/lib/access.js` and the lead routes in `server/app.js`.
- **Root cause:** `leadScope()` grouped `manager` with `admin` (`where: '1 = 1'`), giving managers access to every team's leads. Additionally, `GET /api/leads/:id` and `POST /api/leads/:id/notes` did not enforce `leadScope()`.
- **Fix:** Updated `leadScope()` in `server/lib/access.js` so `manager` is scoped to `leads.team = ?`, and applied `leadScope()` in both `GET /api/leads/:id` and `POST /api/leads/:id/notes`.
- **Verification:** Added `incident 4` in `test/incidents.test.js`, confirming a sales manager sees only sales leads in the list and gets `404` when reading or adding notes to an accounts lead.

## 5. Notes on every lead show up empty after the latest migration
- **How I found it:** Checked `server/migrations/003_notes_content.sql` and `GET /api/leads/:id` in `server/app.js`.
- **Root cause:** Migration `003` added `content` (which starts as `NULL` for existing rows) and then ran `UPDATE notes SET content = body WHERE content IS NOT NULL`, updating zero rows. `GET /api/leads/:id` then read only `notes.content AS text`, returning `null` for existing notes.
- **Fix:** Left `003_notes_content.sql` unchanged (as it has already run in production) and added `server/migrations/004_backfill_notes_content.sql` (`UPDATE notes SET content = body WHERE content IS NULL`). Also switched `GET /api/leads/:id` to `COALESCE(notes.content, notes.body) AS text` as a safeguard for rows inserted with only `body` (such as `server/seed.js`).
- **Verification:** Added `incident 5` in `test/incidents.test.js`, applying migrations `001`–`003`, inserting a note with only `body` populated, running `migrate(db)`, and asserting `notes.content` is backfilled and returned by `GET /api/leads/:id`.

## 6. Thank-you message sent twice and duplicate leads created
- **How I found it:** Traced `web/src/EnquiryForm.jsx` and `POST /api/leads` in `server/app.js`.
- **Root cause:** `EnquiryForm.jsx` sent a `submission_id` per form session but did not disable the submit button while a request was in flight. On the server, `POST /api/leads` had no unique constraint on `submission_id` and called `await mailer.send()` before inserting, allowing concurrent double-taps to insert two rows and send two emails.
- **Fix:** Added a partial unique index on `leads(submission_id)` in `server/migrations/005_unique_submission_id.sql`, changed `POST /api/leads` to execute `INSERT OR IGNORE` before sending the email (returning `200` with the existing lead ID and skipping the email if `result.changes === 0`), and disabled the submit button while submitting in `web/src/EnquiryForm.jsx`.
- **Verification:** Added `incident 6` in `test/incidents.test.js`, sending two concurrent `POST /api/leads` requests with the same `submission_id` and asserting only 1 lead and 1 outbox email are created.