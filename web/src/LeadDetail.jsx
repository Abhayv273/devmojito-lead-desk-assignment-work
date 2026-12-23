import { useEffect, useState } from 'react';
import { api, formatIST } from './api.js';

export default function LeadDetail({ id, onBack }) {
  const [lead, setLead] = useState(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  const load = () => api(`/leads/${id}`).then(setLead).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, [id]);

  async function addNote(e) {
    e.preventDefault();
    try {
      await api(`/leads/${id}/notes`, { method: 'POST', body: { text } });
      setText('');
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  if (error) return <p className="error">{error}</p>;
  if (!lead) return <p>Loading...</p>;

  return (
    <section>
      <button onClick={onBack}>Back to leads</button>
      <h1>{lead.name}</h1>
      <p>
        {lead.email} {lead.phone && `· ${lead.phone}`} · {lead.team} · received {formatIST(lead.created_at)}
      </p>
      <blockquote>{lead.message}</blockquote>
      <h2>Notes</h2>
      {lead.notes.length === 0 && <p>No notes yet.</p>}
      <ul className="notes">
        {lead.notes.map((n) => (
          <li key={n.id}>
            <p>{n.text}</p>
            <small>
              {n.author}, {formatIST(n.created_at)}
            </small>
          </li>
        ))}
      </ul>
      <form onSubmit={addNote}>
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a note" />
        <button type="submit">Add note</button>
      </form>
    </section>
  );
}
