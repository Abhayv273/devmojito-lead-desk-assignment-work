import { openDb, migrate } from './db.js';

const db = openDb(process.env.DB_PATH || 'data/lead-desk.db');
const ran = migrate(db);
console.log(ran.length ? `Applied: ${ran.join(', ')}` : 'Nothing to apply');
