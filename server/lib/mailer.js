// In production this calls the email provider. Locally it writes to the outbox table,
// with a short delay to behave like a network call.
export function createMailer(db, { delayMs = 25 } = {}) {
  return {
    async send({ to, subject, body }) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      db.prepare('INSERT INTO outbox (to_addr, subject, body) VALUES (?, ?, ?)').run(to, subject, body);
    },
  };
}
