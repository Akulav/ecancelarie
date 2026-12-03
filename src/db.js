'use strict';
// Baza de date SQLite (modulul integrat node:sqlite) și folderul de fișiere încărcate.
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'ansc.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS units (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT '',
  parent_id INTEGER REFERENCES units(id),
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  position TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '', -- telefonul de serviciu, completat de administrator
  unit_id INTEGER REFERENCES units(id) ON DELETE SET NULL,
  role TEXT NOT NULL DEFAULT 'user',
  pass_hash TEXT NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#1d4e89',
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  number TEXT NOT NULL DEFAULT '',
  doc_date TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'all',
  -- avizare: până la această dată (AAAA-LL-ZZ, inclusiv) cei care văd documentul îl pot modifica în editor
  review_until TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_documents_date ON documents(doc_date);
CREATE TABLE IF NOT EXISTS document_files (
  id INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  stored TEXT NOT NULL,
  size INTEGER NOT NULL,
  signed_by INTEGER, -- cine a încărcat această versiune semnată
  signed_by_name TEXT, -- numele rămâne chiar dacă utilizatorul este șters
  created_at TEXT,
  -- editarea în pagină: fiecare salvare crește versiunea; versiunea anterioară trece în file_versions
  version INTEGER NOT NULL DEFAULT 1,
  edited_by_name TEXT,
  edited_at TEXT
);
CREATE TABLE IF NOT EXISTS document_tags (
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (document_id, tag_id)
);
CREATE TABLE IF NOT EXISTS document_units (
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  unit_id INTEGER NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  PRIMARY KEY (document_id, unit_id)
);
CREATE TABLE IF NOT EXISTS document_users (
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (document_id, user_id)
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS document_seen (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, document_id)
);
CREATE TABLE IF NOT EXISTS document_signers (
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  signed_at TEXT,
  position INTEGER NOT NULL DEFAULT 0, -- ordinea în lanțul de semnare
  PRIMARY KEY (document_id, user_id)
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  username TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT ''
);
-- jurnalul de audit nu se modifică niciodată: o înregistrare se poate doar șterge (curățarea, consemnată)
CREATE TRIGGER IF NOT EXISTS audit_log_readonly BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'Jurnalul de audit nu poate fi modificat.'); END;
CREATE TABLE IF NOT EXISTS file_versions (
  id INTEGER PRIMARY KEY,
  file_id INTEGER NOT NULL REFERENCES document_files(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  stored TEXT NOT NULL,
  size INTEGER NOT NULL,
  edited_by_name TEXT,
  created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_file_versions_file ON file_versions(file_id);
-- absențele angajaților (concediu, deplasare…): cât timp lipsește, persoana trece la finalul lanțului de semnare
CREATE TABLE IF NOT EXISTS absences (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  from_date TEXT NOT NULL,
  to_date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_absences_user ON absences(user_id, to_date);
-- jetoane de acces pentru asistenții AI (MCP): fiecare acționează în numele utilizatorului care l-a creat,
-- cu aceleași drepturi; se păstrează doar amprenta (sha256), iar jetonul însuși este afișat o singură dată
CREATE TABLE IF NOT EXISTS api_tokens (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  can_write INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  last_used_at TEXT
);
`);

// Bazele de date create de versiunile de dinainte de 1.0.1 nu au toate coloanele de mai sus și nu se mai
// actualizează automat: se pornește o dată versiunea 1.0.1 (care le adaugă), apoi această versiune.
const REQUIRED = { users: ['phone'], documents: ['review_until'], document_signers: ['position'], document_files: ['signed_by_name', 'version', 'edited_at'] };
for (const [table, cols] of Object.entries(REQUIRED)) {
  const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  if (!cols.every((c) => have.has(c))) {
    console.error(`Baza de date din ${DATA_DIR} provine dintr-o versiune mai veche de 1.0.1. Porniți o dată versiunea 1.0.1, apoi pe aceasta.`);
    process.exit(1);
  }
}

// Coloane și tabele adăugate după 1.0.2 (se adaugă automat și în bazele existente).
function addColumn(table, col, def) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
// înlocuitorul pe durata absenței: semnează în locul persoanei absente, în loc ca aceasta să treacă la final
addColumn('absences', 'substitute_id', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
// cine a semnat efectiv, când a semnat un înlocuitor
addColumn('document_signers', 'signed_by_name', 'TEXT');
// termenul de semnare (AAAA-LL-ZZ) și ziua ultimei reamintiri automate trimise
addColumn('documents', 'sign_until', "TEXT NOT NULL DEFAULT ''");
addColumn('documents', 'sign_reminded', "TEXT NOT NULL DEFAULT ''");
// pachet de documente legate (ex. o anexă semnată de alte persoane): același bundle_id = același pachet
addColumn('documents', 'bundle_id', 'INTEGER');
db.exec('CREATE INDEX IF NOT EXISTS idx_documents_bundle ON documents(bundle_id)');
// Refuzul semnării: semnatarul aflat la rând refuză, cu o explicație. Semnăturile existente se anulează, iar
// documentul este retras (îl văd doar autorul, cel care a refuzat și administratorii) până când autorul
// încarcă o versiune nouă sau confirmă repunerea lui în circulație.
addColumn('documents', 'refused_at', 'TEXT');
addColumn('documents', 'refused_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
addColumn('documents', 'refused_by_name', 'TEXT');
addColumn('documents', 'refuse_reason', "TEXT NOT NULL DEFAULT ''");
// Indexuri pentru căutările frecvente (fișierele unui document, documentele de semnat ale unui utilizator,
// filtrele după etichetă / compartiment / persoană, sesiunile, curățarea jurnalului). Fără ele, fiecare
// interogare parcurgea întregul tabel.
db.exec(`
CREATE INDEX IF NOT EXISTS idx_files_document ON document_files(document_id);
CREATE INDEX IF NOT EXISTS idx_signers_user ON document_signers(user_id, signed_at);
CREATE INDEX IF NOT EXISTS idx_document_tags_tag ON document_tags(tag_id);
CREATE INDEX IF NOT EXISTS idx_document_units_unit ON document_units(unit_id);
CREATE INDEX IF NOT EXISTS idx_document_users_user ON document_users(user_id);
CREATE INDEX IF NOT EXISTS idx_documents_created_by ON documents(created_by);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_absences_substitute ON absences(substitute_id);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);
`);

// Jurnalul de audit este un lanț: fiecare înregistrare păstrează amprenta (SHA-256) celei dinainte și pe a ei.
// O înregistrare modificată sau ștearsă din mijlocul jurnalului (de exemplu direct în fișierul bazei de date)
// rupe lanțul, iar pagina Jurnal o arată. Înregistrările vechi, de dinainte de lanț, rămân fără amprentă.
addColumn('audit_log', 'prev_hash', "TEXT NOT NULL DEFAULT ''");
addColumn('audit_log', 'hash', "TEXT NOT NULL DEFAULT ''");
// Înregistrările de azi nu se pot șterge nici din afara aplicației (curățarea se oprește la ziua de ieri).
db.exec(`
CREATE TRIGGER IF NOT EXISTS audit_log_keep_today BEFORE DELETE ON audit_log
WHEN OLD.at >= date('now')
BEGIN SELECT RAISE(ABORT, 'Înregistrările de azi din jurnalul de audit nu pot fi șterse.'); END;
`);

db.exec(`
-- documentele marcate cu stea de fiecare utilizator
CREATE TABLE IF NOT EXISTS document_favorites (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, document_id)
);
`);

const INITIAL_PASSWORD_FILE = path.join(DATA_DIR, 'parola-initiala-admin.txt');

function tx(fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return salt.toString('hex') + ':' + hash.toString('hex');
}

function checkPassword(password, stored) {
  const [saltHex, hashHex] = String(stored).split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

// Prima pornire: cont de administrator și câteva categorii de exemplu (pot fi schimbate din interfață).
if (!db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
  // Parola inițială este aleatorie (nu „admin”), ca nimeni din rețea să nu poată prelua sistemul
  // înainte de prima autentificare. Se găsește în folderul de date și în jurnalul serverului.
  const initial = crypto.randomBytes(12).toString('base64url');
  fs.writeFileSync(
    INITIAL_PASSWORD_FILE,
    `Utilizator: admin\nParola: ${initial}\n\nLa prima autentificare sistemul cere o parolă nouă, iar acest fișier este șters automat.\n`,
    { mode: 0o600 }
  );
  console.log(`\nCont inițial creat — utilizator: admin, parola: ${initial}\n(salvată și în ${INITIAL_PASSWORD_FILE})\n`);
  tx(() => {
    db.prepare(
      "INSERT INTO users (username, full_name, position, role, pass_hash, must_change) VALUES ('admin', 'Administrator', 'Administrator de sistem', 'admin', ?, 1)"
    ).run(hashPassword(initial));
    db.prepare("INSERT INTO units (name, type) VALUES ('Agenția Națională pentru Soluționarea Contestațiilor', 'Instituție')").run();
    const cat = db.prepare('INSERT INTO categories (name, color, sort) VALUES (?, ?, ?)');
    const tag = db.prepare('INSERT INTO tags (category_id, name) VALUES (?, ?)');
    const seed = [
      ['Resurse umane', '#0f766e', ['Concedii', 'Angajări', 'Fișe de post', 'Ordine de personal']],
      ['Documente generale', '#1d4e89', ['Regulament intern', 'Cod de etică', 'Proceduri interne']],
      ['Ordine și dispoziții', '#9a3412', ['Ordine', 'Dispoziții']],
    ];
    seed.forEach(([name, color, tags], i) => {
      const id = Number(cat.run(name, color, i).lastInsertRowid);
      for (const t of tags) tag.run(id, t);
    });
  });
}
db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());

module.exports = { db, tx, hashPassword, checkPassword, UPLOAD_DIR, DATA_DIR, INITIAL_PASSWORD_FILE };
