import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';

export function openDb(path = process.env.DB_PATH || 'payments.db') {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS charges (id TEXT PRIMARY KEY, merchant TEXT NOT NULL, idem_key TEXT NOT NULL, fingerprint TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, lease_until INTEGER, lease_token TEXT, created_at INTEGER NOT NULL, UNIQUE(merchant, idem_key));
    CREATE TABLE IF NOT EXISTS processor_charges (charge_id TEXT PRIMARY KEY, amount INTEGER NOT NULL, currency TEXT NOT NULL, created_at INTEGER NOT NULL);`);
  return db;
}
export function createCharge(db, merchant, key, amount, currency) {
  const fingerprint = createHash('sha256').update(JSON.stringify([amount,currency])).digest('hex');
  db.exec('BEGIN IMMEDIATE');
  try {
    let row = db.prepare('SELECT * FROM charges WHERE merchant=? AND idem_key=?').get(merchant,key);
    if (row && row.fingerprint !== fingerprint) { db.exec('ROLLBACK'); return { conflict:true }; }
    const created = !row;
    if (!row) {
      db.prepare('INSERT INTO charges(id,merchant,idem_key,fingerprint,amount,currency,created_at) VALUES(?,?,?,?,?,?,?)').run(randomUUID(),merchant,key,fingerprint,amount,currency,Date.now());
      row = db.prepare('SELECT * FROM charges WHERE merchant=? AND idem_key=?').get(merchant,key);
    }
    db.exec('COMMIT'); return { row, created };
  } catch(e) { db.exec('ROLLBACK'); throw e; }
}
export function publicCharge(r) { return { id:r.id, merchant:r.merchant, amount:r.amount, currency:r.currency, status:r.status, attempts:r.attempts }; }
export function claim(db, leaseMs) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const now=Date.now();
    const row=db.prepare("SELECT * FROM charges WHERE status='pending' OR (status='processing' AND lease_until < ?) ORDER BY created_at LIMIT 1").get(now);
    if (!row) { db.exec('COMMIT'); return null; }
    const token=randomUUID();
    db.prepare("UPDATE charges SET status='processing', attempts=attempts+1, lease_until=?, lease_token=? WHERE id=?").run(now+leaseMs,token,row.id);
    db.exec('COMMIT'); return {...row,lease_token:token};
  } catch(e) { db.exec('ROLLBACK'); throw e; }
}
export function fakeCharge(db,row) {
  db.prepare('INSERT OR IGNORE INTO processor_charges(charge_id,amount,currency,created_at) VALUES(?,?,?,?)').run(row.id,row.amount,row.currency,Date.now());
}
export function complete(db,row) { db.prepare("UPDATE charges SET status='succeeded', lease_until=NULL, lease_token=NULL WHERE id=? AND status='processing' AND lease_token=?").run(row.id,row.lease_token); }
export function retry(db,row) { db.prepare("UPDATE charges SET status='pending', lease_until=NULL, lease_token=NULL WHERE id=? AND lease_token=?").run(row.id,row.lease_token); }
