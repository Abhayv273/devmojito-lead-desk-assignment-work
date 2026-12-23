import { useEffect, useState } from 'react';
import { api, getUser, setUser } from './api.js';
import Dashboard from './Dashboard.jsx';
import LeadList from './LeadList.jsx';
import LeadDetail from './LeadDetail.jsx';
import EnquiryForm from './EnquiryForm.jsx';

export default function App() {
  const [users, setUsers] = useState([]);
  const [userId, setUserId] = useState(getUser());
  const [page, setPage] = useState({ name: 'dashboard' });

  useEffect(() => {
    api('/users').then(setUsers).catch(() => setUsers([]));
  }, []);

  function switchUser(id) {
    setUser(id);
    setUserId(id);
    setPage({ name: 'leads' });
  }

  return (
    <div className="shell">
      <header>
        <strong>Lead Desk</strong>
        <nav>
          <button onClick={() => setPage({ name: 'dashboard' })}>Dashboard</button>
          <button onClick={() => setPage({ name: 'leads' })}>Leads</button>
          <button onClick={() => setPage({ name: 'form' })}>Enquiry form</button>
        </nav>
        <label>
          Signed in as{' '}
          <select value={userId} onChange={(e) => switchUser(Number(e.target.value))}>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.role}, {u.team})
              </option>
            ))}
          </select>
        </label>
      </header>
      <main>
        {page.name === 'dashboard' && <Dashboard />}
        {page.name === 'leads' && <LeadList key={userId} onOpen={(id) => setPage({ name: 'lead', id })} />}
        {page.name === 'lead' && <LeadDetail id={page.id} onBack={() => setPage({ name: 'leads' })} />}
        {page.name === 'form' && <EnquiryForm />}
      </main>
    </div>
  );
}
