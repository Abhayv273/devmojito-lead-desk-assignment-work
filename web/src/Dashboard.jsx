import { useEffect, useState } from 'react';
import { api } from './api.js';

export default function Dashboard() {
  const [stats, setStats] = useState(null);
  const [digest, setDigest] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const load = () => api('/stats').then(setStats).catch((e) => setError(e.message));
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, []);

  async function sendDigest() {
    setError('');
    try {
      setDigest(await api('/internal/digest', { method: 'POST' }));
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <section>
      <h1>Dashboard</h1>
      <div className="card big">
        <span>Leads today</span>
        <strong>{stats ? stats.leadsToday : '...'}</strong>
      </div>
      <button onClick={sendDigest}>Send yesterday's summary now</button>
      {digest && (
        <p>
          Summary for {digest.date}: {digest.count} leads.
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
