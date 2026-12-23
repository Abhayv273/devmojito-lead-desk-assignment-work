import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openDb, migrate } from '../server/db.js';
import { createApp } from '../server/app.js';
import { createMailer } from '../server/lib/mailer.js';
import { startTestServer, addUser } from './helpers.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(HERE, '..', 'server', 'migrations');
const DIGEST_URL = pathToFileURL(join(HERE, '..', 'server', 'lib', 'digest.js')).href;

// Incident 1: Late-night leads (00:00–05:30 IST) missing from next morning's summary
test('incident 1: digest window starts at IST midnight even when server runs in UTC', async () => {
  const now = new Date('2026-04-15T09:00:00+05:30');
  const script = `import(${JSON.stringify(DIGEST_URL)}).then((m) => { const w = m.digestWindow(new Date(${JSON.stringify(now.toISOString())})); console.log(JSON.stringify({ start: w.start.toISOString(), end: w.end.toISOString() })); });`;
  const output = execFileSync(process.execPath, ['-e', script], {
    env: { ...process.env, TZ: 'UTC' },
    encoding: 'utf8',
  }).trim();
  const windowUtc = JSON.parse(output);
  assert.equal(windowUtc.start, '2026-04-13T18:30:00.000Z');
  assert.equal(windowUtc.end, '2026-04-14T18:29:59.999Z');

  const t = await startTestServer({ clock: () => now });
  // Lead created at 01:00 AM IST on 2026-04-14 (= 2026-04-13T19:30:00.000Z)
  t.db
    .prepare('INSERT INTO leads (name, email, message, team, created_at) VALUES (?, ?, ?, ?, ?)')
    .run('Night Owl', 'owl@mail.example', 'Late enquiry', 'sales', '2026-04-13T19:30:00.000Z');

  const res = await t.request('/api/internal/digest', { method: 'POST' });
  assert.equal(res.status, 200);
  assert.equal(res.body.count, 1);
  assert.equal(res.body.leads[0].name, 'Night Owl');
  await t.close();
});

// Incident 2: Leads today counter resets across server instances / restarts
test('incident 2: leadsToday counter persists across separate app instances', async () => {
  const db = openDb(':memory:');
  migrate(db);
  const now = new Date();
  const app1 = createApp({ db, mailer: createMailer(db, { delayMs: 1 }), clock: () => now });
  const app2 = createApp({ db, mailer: createMailer(db, { delayMs: 1 }), clock: () => now });

  const s1 = await new Promise((r) => { const s = app1.listen(0, () => r(s)); });
  const s2 = await new Promise((r) => { const s = app2.listen(0, () => r(s)); });

  const base1 = `http://127.0.0.1:${s1.address().port}`;
  const base2 = `http://127.0.0.1:${s2.address().port}`;

  await fetch(`${base1}/api/leads`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'A', email: 'a@mail.example', message: 'Hi' }),
  });

  // Query stats from a brand-new instance sharing the same database
  const res = await fetch(`${base2}/api/stats`);
  const body = await res.json();
  assert.equal(body.leadsToday, 1);

  await new Promise((r) => s1.close(r));
  await new Promise((r) => s2.close(r));
});

// Incident 3: Leads list N+1 query performance
test('incident 3: listing leads uses a single query instead of N+1 queries', async () => {
  const t = await startTestServer();
  addUser(t.db, { id: 1, role: 'admin', team: 'sales' });

  const insertLead = t.db.prepare('INSERT INTO leads (name, email, message, team, owner_id) VALUES (?, ?, ?, ?, ?)');
  let firstLeadId;
  for (let i = 0; i < 50; i++) {
    const info = insertLead.run(`Lead ${i}`, `lead${i}@mail.example`, 'Hello', 'sales', 1);
    if (i === 0) firstLeadId = Number(info.lastInsertRowid);
  }
  t.db
    .prepare('INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, ?, ?, ?)')
    .run(firstLeadId, 1, 'First note', 'First note');

  let prepareCount = 0;
  const originalPrepare = t.db.prepare.bind(t.db);
  t.db.prepare = (...args) => {
    prepareCount += 1;
    return originalPrepare(...args);
  };

  const res = await t.request('/api/leads', { userId: 1 });
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 50);
  const first = res.body.find((l) => l.id === firstLeadId);
  assert.equal(first.owner_name, 'User 1');
  assert.equal(first.notes_count, 1);
  // 1 query for requireUser + 1 query for GET /api/leads = 2 total
  assert.ok(prepareCount <= 2, `Expected <= 2 queries, got ${prepareCount}`);
  await t.close();
});

// Incident 4: Sales manager seeing Accounts team leads
test('incident 4: sales manager only sees and modifies sales team leads', async () => {
  const t = await startTestServer();
  addUser(t.db, { id: 2, role: 'manager', team: 'sales' });

  await t.request('/api/leads', {
    method: 'POST',
    body: { name: 'Sales Lead', email: 's@mail.example', message: 'Quote', team: 'sales' },
  });
  const acc = await t.request('/api/leads', {
    method: 'POST',
    body: { name: 'Accounts Lead', email: 'a@mail.example', message: 'Invoice', team: 'accounts' },
  });

  const listRes = await t.request('/api/leads', { userId: 2 });
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.length, 1);
  assert.equal(listRes.body[0].team, 'sales');

  const detailRes = await t.request(`/api/leads/${acc.body.id}`, { userId: 2 });
  assert.equal(detailRes.status, 404);

  const noteRes = await t.request(`/api/leads/${acc.body.id}/notes`, {
    method: 'POST',
    userId: 2,
    body: { text: 'Should be blocked' },
  });
  assert.equal(noteRes.status, 404);
  await t.close();
});

// Incident 5: Notes empty after migration 003
test('incident 5: migration 004 backfills notes.content from notes.body', async () => {
  const db = openDb(':memory:');
  db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  for (const file of ['001_init.sql', '002_notes.sql', '003_notes_content.sql']) {
    db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(file, new Date().toISOString());
  }

  addUser(db, { id: 1, role: 'admin', team: 'sales' });
  const { lastInsertRowid: leadId } = db
    .prepare('INSERT INTO leads (name, email, message, team) VALUES (?, ?, ?, ?)')
    .run('Client', 'c@mail.example', 'Hello', 'sales');
  db.prepare('INSERT INTO notes (lead_id, author_id, body) VALUES (?, ?, ?)').run(
    leadId,
    1,
    'Called client, waiting for reply.',
  );

  // Run pending migrations (004 and 005)
  migrate(db);

  const row = db.prepare('SELECT content FROM notes WHERE lead_id = ?').get(leadId);
  assert.equal(row.content, 'Called client, waiting for reply.');

  const app = createApp({ db, mailer: createMailer(db, { delayMs: 1 }) });
  const server = await new Promise((r) => {
    const s = app.listen(0, () => r(s));
  });
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/leads/${leadId}`, {
    headers: { 'x-user-id': '1' },
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.notes[0].text, 'Called client, waiting for reply.');
  await new Promise((r) => server.close(r));
});

// Incident 6: Duplicate submissions send email twice and create duplicate leads
test('incident 6: concurrent duplicate submission_id creates one lead and sends one email', async () => {
  const t = await startTestServer();
  const payload = {
    name: 'Double Tapper',
    email: 'double@mail.example',
    message: 'Need a website',
    submission_id: 'sub-12345',
  };

  const [r1, r2] = await Promise.all([
    t.request('/api/leads', { method: 'POST', body: payload }),
    t.request('/api/leads', { method: 'POST', body: payload }),
  ]);

  assert.ok([200, 201].includes(r1.status));
  assert.ok([200, 201].includes(r2.status));
  assert.equal(r1.body.id, r2.body.id);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 1);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1);
  await t.close();
});