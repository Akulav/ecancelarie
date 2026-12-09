'use strict';
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');
const Fastify = require('fastify');
const { db, tx, hashPassword, checkPassword, UPLOAD_DIR, DATA_DIR, INITIAL_PASSWORD_FILE } = require('./db');
const mail = require('./mail');
const backup = require('./backup');
const pdfsig = require('./pdfsig');
const zip = require('./zip');

const PORT = Number(process.env.PORT) || 3080;
const HOST = process.env.HOST || '0.0.0.0';
const MAX_FILE = 50 * 1024 * 1024;
// Sesiunea expiră după 30 de zile fără activitate; fiecare folosire o prelungește (cel mult o dată pe oră,
// ca baza de date să nu fie scrisă la fiecare cerere). Ieșirea, schimbarea parolei sau dezactivarea contului o închid imediat.
const SESSION_MS = 30 * 24 * 3600 * 1000;
const SESSION_RENEW_MS = 3600 * 1000;
function setSessionCookie(req, reply, token) {
  reply.setCookie('sid', token, {
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure: isHttps(req),
    maxAge: SESSION_MS / 1000,
  });
}
const ROLES = ['admin', 'editor', 'user'];

// Antetele X-Forwarded-* sunt crezute doar dacă vin de la un proxy de pe aceeași mașină (cazul obișnuit).
// Astfel adresa IP reală ajunge în jurnal și în limitarea autentificărilor, fără a putea fi falsificată din rețea.
// TRUST_PROXY: „true” = orice proxy, un număr = câte proxy-uri în față, altfel adrese IP/CIDR separate prin virgulă.
function trustProxySetting(v) {
  if (!v) return 'loopback';
  if (v === 'true') return true;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}
const app = Fastify({ logger: { level: 'warn' }, trustProxy: trustProxySetting(process.env.TRUST_PROXY) });

// ---------- utilitare ----------
const fail = (code, message) => Object.assign(new Error(message), { statusCode: code, expose: true });
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
// Câmpurile pe un singur rând (denumiri, nume, numere) nu păstrează tab-uri și rupturi de rând: ajung în subiectul
// e-mailurilor, în antetul Content-Disposition și în jurnal, unde un rând nou ar putea falsifica o înregistrare.
const LINEBREAKS = /[\t\r\n\u0085\u2028\u2029]+/g;
const str = (v, max) => String(v ?? '').replace(CONTROL, '').replace(LINEBREAKS, ' ').trim().slice(0, max);
// Textele pe mai multe rânduri (descriere, motivul refuzului, comentarii): rândurile noi rămân.
const text = (v, max) => String(v ?? '').replace(CONTROL, '').replace(/\r\n?/g, '\n').trim().slice(0, max);
// Numele unui fișier încărcat: fără cale, fără caractere de control bidirecționale (care ar putea ascunde extensia
// reală, ex. „factura\u202efdp.exe”) și fără punctele / spațiile finale pe care Windows le elimină („x.exe.” → „x.exe”).
// eslint-disable-next-line no-misleading-character-class
const BIDI = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const fileName = (v) => str(path.basename(String(v ?? '').replace(/\\/g, '/')).replace(BIDI, ''), 200).replace(/[. ]+$/, '');
const isId = (n) => Number.isSafeInteger(n) && n > 0;
const idOrNull = (v) => (v === null || v === undefined || v === '' ? null : isId(Number(v)) ? Number(v) : null);
const idList = (v) => [...new Set((Array.isArray(v) ? v : []).slice(0, 2000).map(Number).filter(isId))];
// Identificatorul din adresă (/api/.../:id); orice altceva decât un număr pozitiv înseamnă „nu există”.
const paramId = (req) => {
  const n = Number(req.params.id);
  if (!isId(n)) throw fail(404, 'Înregistrarea nu a fost găsită.');
  return n;
};
const EMAIL_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const lastId = (r) => Number(r.lastInsertRowid);

function unitMap() {
  return new Map(db.prepare('SELECT id, name, type, parent_id, sort FROM units').all().map((u) => [u.id, u]));
}
// Subdiviziunea utilizatorului și toate cele ierarhic superioare: un document partajat
// cu o direcție este vizibil și serviciilor/secțiilor din subordinea ei.
function unitChain(unitId) {
  const map = unitMap();
  const chain = [];
  let cur = map.get(unitId);
  while (cur && !chain.includes(cur.id)) {
    chain.push(cur.id);
    cur = map.get(cur.parent_id);
  }
  return chain;
}

function accessClause(user) {
  if (user.role === 'admin') return { sql: '1=1', params: [] };
  const chain = unitChain(user.unit_id);
  const marks = chain.length ? chain.map(() => '?').join(',') : 'NULL';
  return {
    sql: `(d.visibility = 'all' OR d.created_by = ?
      OR EXISTS (SELECT 1 FROM document_users x WHERE x.document_id = d.id AND x.user_id = ?)
      OR EXISTS (SELECT 1 FROM document_signers x WHERE x.document_id = d.id AND x.user_id = ?)
      OR EXISTS (SELECT 1 FROM document_units x WHERE x.document_id = d.id AND x.unit_id IN (${marks}))
      OR EXISTS (SELECT 1 FROM document_signers x JOIN absences ab ON ab.user_id = x.user_id
                 WHERE x.document_id = d.id AND x.signed_at IS NULL AND ab.substitute_id = ? AND ab.from_date <= ? AND ab.to_date >= ?))`,
    // înlocuitorul unei persoane absente vede documentele pe care aceasta le are de semnat
    params: [user.id, user.id, user.id, ...chain, user.id, localToday(), localToday()],
  };
}
const canEdit = (user, doc) => user.role === 'admin' || (user.role === 'editor' && doc.created_by === user.id);
// Un document pe care cineva l-a semnat deja poate fi șters doar de un administrator.
const canDelete = (user, doc, signers) => user.role === 'admin' || (canEdit(user, doc) && !signers.some((s) => s.signed_at));

function removeStored(names) {
  for (const n of names) fs.rm(path.join(UPLOAD_DIR, n), { force: true }, () => {});
}
const versionsStored = (fileId) => db.prepare('SELECT stored FROM file_versions WHERE file_id = ?').all(fileId).map((v) => v.stored);

// data de azi după ceasul local al serverului (același fus orar cu utilizatorii)
function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
// data de azi plus `n` zile, după același ceas
function localDay(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// „Spre informare” este deschisă până la sfârșitul zilei-termen, inclusiv (fără termen: cât timp este activată).
const informOpen = (doc) => !!doc.informare && (!doc.review_until || doc.review_until >= localToday());
// Fișierele la care se poate contribui la informare: Word și Excel (versiunea încărcată este din aceeași familie).
const INFORM_KINDS = { word: ['.doc', '.docx', '.odt', '.rtf'], excel: ['.xls', '.xlsx', '.ods', '.csv'] };
const informKind = (name) => Object.keys(INFORM_KINDS).find((k) => INFORM_KINDS[k].includes(path.extname(String(name)).toLowerCase())) || null;
const MAX_COMMENT = 256;
const MAX_CONTRIBUTIONS = 10;

// ---------- autentificare ----------
// Încercările eșuate se numără pe (IP + utilizator) și pe IP; după prag urmează o pauză de 10 minute.
const loginFails = new Map(); // cheie -> { count, until, last }
const isBlocked = (key) => (loginFails.get(key)?.until || 0) > Date.now();
function recordFail(key, max) {
  const f = loginFails.get(key) || { count: 0, until: 0 };
  f.count++;
  f.last = Date.now();
  if (f.count >= max) {
    f.count = 0;
    f.until = Date.now() + 10 * 60000;
  }
  loginFails.set(key, f);
}
const reminded = new Map(); // document -> momentul ultimei retrimiteri a e-mailului de semnare
// Jetoane de semnare pentru puntea FleetView (browser → tava FleetView → MoldSign).
// Browserul obține un jeton după autentificare și îl trimite tăvii; tava îl validează
// apelând înapoi /api/sign/validate. Jetonul este legat de utilizator și expiră repede.
const signTokens = new Map(); // sha(token) -> { userId, exp }
const SIGN_TOKEN_MS = 15 * 60000; // acoperă o sesiune de semnare (PIN + așteptare ~5 min)
const MAX_SIGN_TOKENS_PER_USER = 5;
setInterval(() => {
  const now = Date.now();
  for (const [k, f] of loginFails) if (f.until < now && f.last < now - 30 * 60000) loginFails.delete(k);
  for (const [k, t] of reminded) if (t < now - 10 * 60000) reminded.delete(k);
  for (const [k, t] of signTokens) if (t.exp < now) signTokens.delete(k);
}, 5 * 60000).unref();
// Verificată când utilizatorul nu există, ca timpul de răspuns să nu trădeze ce conturi sunt reale.
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

const isHttps = (req) => req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';
// Jetoanele de semnare ale unui utilizator dispar la schimbarea parolei, la dezactivarea sau ștergerea contului.
function dropSignTokens(userId) {
  for (const [k, t] of signTokens) if (t.userId === userId) signTokens.delete(k);
}

// Jurnal de audit: cine, ce și când. Nu se șterge la import și nu poate fi modificat din interfață.
const AUDIT_RETENTION_DAYS = 90;
// Fiecare înregistrare intră în lanț (vezi db.js): amprenta ei acoperă ora, utilizatorul, IP-ul, acțiunea,
// detaliile și amprenta înregistrării anterioare.
const auditLast = db.prepare("SELECT hash FROM audit_log WHERE hash <> '' ORDER BY id DESC LIMIT 1");
const auditInsertRow = db.prepare('INSERT INTO audit_log (at, username, ip, action, details, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?)');
const auditHash = (prev, r) => sha([prev, r.at, r.username, r.ip, r.action, r.details].join('\n'));
function auditAppend(username, ip, action, details) {
  // aceeași formă ca datetime('now') din SQLite (UTC), ca ora să fie comparabilă cu înregistrările vechi
  const at = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const row = { at, username: String(username || ''), ip: String(ip || ''), action: String(action), details: String(details || '') };
  // citirea amprentei anterioare și inserarea sunt sincrone (node:sqlite), deci nicio altă cerere nu se poate
  // intercala între ele; o tranzacție nu este necesară (și n-ar merge: audit() se apelează și din tranzacții)
  const prev = auditLast.get()?.hash || '';
  auditInsertRow.run(row.at, row.username, row.ip, row.action, row.details, prev, auditHash(prev, row));
}
const auditInsert = { run: (username, ip, action, details) => auditAppend(username, ip, action, details) };
function audit(req, action, details = '', username) {
  try {
    // acțiunile făcute de un asistent AI (MCP) poartă și numele jetonului folosit
    const via = req.viaToken ? ` [AI: ${req.viaToken}]` : '';
    auditAppend(username || req.user?.username || '', req.ip || '', action, (String(details).slice(0, 480) + via).slice(0, 500));
  } catch (e) {
    req.log.error(e);
  }
}

// Verifică lanțul jurnalului: fiecare amprentă se recalculează, iar fiecare înregistrare trebuie să se lege de cea
// dinaintea ei. Ștergerea celor mai vechi înregistrări (curățarea) nu rupe lanțul; o modificare sau o ștergere
// din mijloc, da. Înregistrările de dinainte de lanț (fără amprentă) nu se pot verifica și se numără separat.
function verifyAudit() {
  let prev = null;
  let checked = 0;
  let legacy = 0;
  for (const r of db.prepare('SELECT id, at, username, ip, action, details, prev_hash, hash FROM audit_log ORDER BY id').iterate()) {
    if (!r.hash) {
      legacy++;
      continue;
    }
    if (auditHash(r.prev_hash, r) !== r.hash) return { ok: false, checked, legacy, brokenAt: r.id, reason: 'înregistrare modificată' };
    if (prev !== null && r.prev_hash !== prev) return { ok: false, checked, legacy, brokenAt: r.id, reason: 'înregistrare lipsă înaintea acesteia' };
    prev = r.hash;
    checked++;
  }
  return { ok: true, checked, legacy };
}

async function requireUser(req, reply) {
  const sid = req.cookies.sid;
  const user = sid
    ? db
        .prepare(
          `SELECT u.id, u.username, u.full_name, u.position, u.email, u.unit_id, u.role, u.must_change, u.created_at, s.expires_at
           FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`
        )
        .get(sha(sid), Date.now())
    : null;
  if (!user) throw fail(401, 'Este necesară autentificarea.');
  const { expires_at, ...me } = user;
  // prelungirea sesiunii: utilizatorul activ nu mai este deconectat
  if (reply && expires_at - Date.now() < SESSION_MS - SESSION_RENEW_MS) {
    db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(Date.now() + SESSION_MS, sha(sid));
    setSessionCookie(req, reply, sid);
  }
  if (user.must_change && !req.routeOptions.config.allowMustChange) throw fail(403, 'Schimbați mai întâi parola.');
  req.user = me;
  if (me.role === 'admin') rememberOrigin(req);
}

// Adresa aplicației din linkurile e-mailurilor: „Adresa aplicației” din Setări sau, dacă lipsește, adresa văzută
// ultima dată în browserul unui administrator (păstrată în baza de date, ca reamintirile automate să o aibă și
// după o repornire). Antetul Host trimis de alți utilizatori nu se folosește: ar putea fi falsificat, iar
// e-mailurile către colegi ar duce pe alt site.
const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i;
let seenOrigin = db.prepare("SELECT value FROM settings WHERE key = 'seen_origin'").get()?.value || '';
function rememberOrigin(req) {
  if (mail.getSettings().app_url || !HOST_RE.test(String(req.host || ''))) return;
  const o = `${req.protocol === 'https' ? 'https' : 'http'}://${req.host}`;
  if (o === seenOrigin) return;
  seenOrigin = o;
  db.prepare("INSERT INTO settings (key, value) VALUES ('seen_origin', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(o);
}
async function requireAdmin(req, reply) {
  await requireUser(req, reply);
  if (req.user.role !== 'admin') throw fail(403, 'Acțiune permisă doar administratorilor.');
}
async function requireEditor(req, reply) {
  await requireUser(req, reply);
  if (req.user.role === 'user') throw fail(403, 'Nu aveți dreptul de a adăuga documente.');
}

// Autentifică apelul venit de la puntea FleetView: jetonul de semnare (trimis în corp)
// ține loc de sesiune, deoarece tava nu are cookie-ul utilizatorului. Nu atinge req.user.
async function requireSignToken(req) {
  const token = typeof req.body?.token === 'string' ? req.body.token : '';
  const rec = token ? signTokens.get(sha(token)) : null;
  if (!rec || rec.exp < Date.now()) throw fail(401, 'Jeton de semnare invalid sau expirat.');
  const u = db.prepare('SELECT id, username, full_name, active FROM users WHERE id = ?').get(rec.userId);
  if (!u || !u.active) throw fail(401, 'Jeton de semnare invalid sau expirat.');
  req.signUser = u;
}

function activeAdminsExcept(id) {
  return db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id <> ?").get(id).n;
}

// ---------- validări ----------
function readUnit(body, selfId) {
  const name = str(body.name, 200);
  if (!name) throw fail(400, 'Introduceți denumirea subdiviziunii.');
  const parent_id = idOrNull(body.parent_id);
  const map = unitMap();
  if (parent_id !== null) {
    if (!map.has(parent_id)) throw fail(400, 'Subdiviziunea superioară nu există.');
    // nu permitem cicluri în ierarhie
    for (let cur = map.get(parent_id), n = 0; cur && n < 1000; cur = map.get(cur.parent_id), n++) {
      if (cur.id === selfId) throw fail(400, 'O subdiviziune nu poate fi subordonată ei înseși.');
    }
  }
  return { name, type: str(body.type, 60), parent_id, sort: Number.isInteger(Number(body.sort)) ? Number(body.sort) : 0 };
}

function readUser(body) {
  const full_name = str(body.full_name, 150);
  if (!full_name) throw fail(400, 'Introduceți numele și prenumele.');
  const username = str(body.username, 40).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
    throw fail(400, 'Numele de utilizator: 3–40 caractere, doar litere latine, cifre, punct, cratimă sau _.');
  }
  const role = ROLES.includes(body.role) ? body.role : 'user';
  const unit_id = idOrNull(body.unit_id);
  if (unit_id !== null && !unitMap().has(unit_id)) throw fail(400, 'Subdiviziunea selectată nu există.');
  const email = str(body.email, 150);
  if (email && !EMAIL_RE.test(email)) throw fail(400, 'Adresa de e-mail nu este validă.');
  const phone = str(body.phone, 40);
  if (phone && !/^[0-9+()./ -]{3,40}$/.test(phone)) throw fail(400, 'Numărul de telefon poate conține doar cifre, spații și + ( ) - . /');
  return { full_name, username, role, unit_id, position: str(body.position, 150), email, phone, active: body.active === false ? 0 : 1 };
}

// Parolă temporară ușor de transmis: fără caractere care se confundă (0/O, 1/l/I).
function tempPassword() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(12);
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

function readPassword(v) {
  const p = String(v ?? '');
  if (p.length < 10 || p.length > 200) throw fail(400, 'Parola trebuie să aibă cel puțin 10 caractere.');
  if (/^(.)\1*$/.test(p) || ['1234567890', 'parola1234', 'password123', 'qwertyuiop'].includes(p.toLowerCase())) {
    throw fail(400, 'Parola este prea ușor de ghicit.');
  }
  return p;
}

// Data calendaristică reală (respinge 2024-02-31 etc.), într-un interval rezonabil.
function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  const y = Number(s.slice(0, 4));
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && y >= 1900 && y <= 2200;
}

function readDoc(data, docId = null) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw fail(400, 'Date lipsă.');
  const title = str(data.title, 300);
  if (!title) throw fail(400, 'Introduceți denumirea documentului.');
  // data poate lipsi (formulare, modele, documente de referință): se păstrează ca șir gol
  const doc_date = str(data.doc_date, 10);
  if (doc_date && !validDate(doc_date)) throw fail(400, 'Indicați o dată validă a documentului sau bifați „fără dată”.');
  const visibility = data.visibility === 'restricted' ? 'restricted' : 'all';
  const exists = (table, ids) => {
    const q = db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`);
    return ids.filter((id) => q.get(id));
  };
  return {
    title,
    doc_date,
    visibility,
    number: str(data.number, 60),
    description: text(data.description, 5000),
    // spre informare, cu termen opțional
    informare: data.informare === true,
    review_until: data.informare === true && data.review_until && validDate(str(data.review_until, 10)) ? str(data.review_until, 10) : '',
    sign_until: data.sign_until && validDate(str(data.sign_until, 10)) ? str(data.sign_until, 10) : '',
    tagIds: exists('tags', idList(data.tagIds)),
    unitIds: visibility === 'restricted' ? exists('units', idList(data.unitIds)) : [],
    userIds: visibility === 'restricted' ? exists('users', idList(data.userIds)) : [],
    signers: readSigners(data.signers, docId),
    removeFileIds: idList(data.removeFileIds),
  };
}
// Semnatarii fiecărui PDF, în ordinea semnării: { "f12": [id, …] } pentru un fișier existent, { "n0": [id, …] }
// pentru al câtelea fișier încărcat acum. Semnatarii noi trebuie să aibă cont activ (altfel lanțul s-ar bloca);
// cei deja în lanțurile documentului rămân chiar dacă între timp contul a fost dezactivat.
function readSigners(v, docId) {
  const out = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [k, ids] of Object.entries(v).slice(0, 60)) {
    if (!/^[fn]\d{1,9}$/.test(k)) continue;
    out[k] = idList(ids).slice(0, 50).filter((uid) => signerOk.get(uid, docId ?? 0, uid));
  }
  return out;
}
const signerOk = db.prepare(
  'SELECT 1 FROM users u WHERE u.id = ? AND (u.active = 1 OR EXISTS (SELECT 1 FROM document_signers s WHERE s.document_id = ? AND s.user_id = ?))'
);

async function readDocForm(req, docId = null) {
  const { data, saved } = await readUploads(req);
  try {
    return { doc: readDoc(data, docId), saved };
  } catch (e) {
    removeStored(saved.map((f) => f.stored));
    throw e;
  }
}

function fileHash(stored) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(path.join(UPLOAD_DIR, stored)).on('data', (c) => h.update(c)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

// Programe și scripturi: nu au ce căuta într-un sistem de documente, iar un astfel de fișier descărcat de pe un
// server intern de încredere este exact ce ar folosi un atacator.
// Pe lângă programe: scurtături, pachete de instalare și imagini de disc care se deschid sau se execută cu un dublu clic.
const BLOCKED_EXT = new Set([
  '.exe', '.msi', '.msp', '.mst', '.bat', '.cmd', '.com', '.pif', '.scr', '.ps1', '.psm1', '.psd1', '.ps1xml', '.psc1',
  '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.wsc', '.sct', '.hta', '.lnk', '.url', '.scf', '.cpl', '.msc', '.jar',
  '.reg', '.inf', '.dll', '.sys', '.sh', '.chm', '.gadget', '.application', '.appref-ms', '.appx', '.appxbundle', '.msix',
  '.msixbundle', '.iso', '.img', '.vhd', '.vhdx', '.xll', '.diagcab', '.library-ms', '.settingcontent-ms',
]);

// Citește formularul multipart: câmpul „data” (JSON) și fișierele, scrise direct pe disc.
async function readUploads(req) {
  let data = null;
  const saved = [];
  try {
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        if (!part.filename) {
          part.file.resume();
          continue;
        }
        const name = fileName(part.filename) || 'fisier';
        if (BLOCKED_EXT.has(path.extname(name).toLowerCase())) {
          part.file.resume();
          throw fail(400, `Fișierele de tip ${path.extname(name).toLowerCase()} (programe și scripturi) nu se pot încărca.`);
        }
        const stored = crypto.randomBytes(16).toString('hex');
        saved.push({ stored, name, size: 0 });
        await pipeline(part.file, fs.createWriteStream(path.join(UPLOAD_DIR, stored)));
        if (part.file.truncated) throw fail(413, 'Fișierul depășește limita de 50 MB.');
        saved[saved.length - 1].size = fs.statSync(path.join(UPLOAD_DIR, stored)).size;
      } else if (part.fieldname === 'data') {
        try {
          data = JSON.parse(part.value);
        } catch {
          throw fail(400, 'Date invalide.');
        }
      }
    }
    return { data, saved };
  } catch (e) {
    removeStored(saved.map((f) => f.stored));
    throw e;
  }
}
// Cererea este refuzată oricum: citim corpul până la capăt (fără a scrie nimic pe disc),
// altfel browserul vede o conexiune întreruptă în loc de mesajul de eroare.
async function discardUploads(req) {
  try {
    for await (const part of req.parts()) if (part.type === 'file') part.file.resume();
  } catch {}
}

// Fiecare PDF are lanțul lui: următorul la rând este primul semnatar (după poziție) care încă nu a semnat acel fișier.
// Lanțurile fișierelor unui document merg în paralel; aceeași persoană poate fi în mai multe și semnează fiecare fișier.
// Cine este absent azi (concediu, deplasare…) fără înlocuitor trece la finalul lanțului până se întoarce;
// dacă au rămas doar persoane absente, rândul este tot al lor. Cine are înlocuitor își păstrează locul,
// iar înlocuitorul semnează în locul lui (vezi actorOf).
const ABSENT_NOW = `EXISTS (SELECT 1 FROM absences a WHERE a.user_id = s.user_id AND a.from_date <= ? AND a.to_date >= ?
  AND NOT EXISTS (SELECT 1 FROM users su WHERE su.id = a.substitute_id AND su.active = 1))`;
// Cât timp semnarea unui fișier este refuzată, nu este rândul nimănui la acel fișier.
function currentSigner(fileId) {
  const today = localToday();
  const r = db
    .prepare(
      `SELECT s.user_id FROM document_signers s JOIN document_files f ON f.id = s.file_id
       WHERE s.file_id = ? AND s.signed_at IS NULL AND f.refused_at IS NULL
       ORDER BY ${ABSENT_NOW}, s.position, s.user_id LIMIT 1`
    )
    .get(fileId, today, today);
  return r ? r.user_id : null;
}
// Cine este la rând acum, la fiecare fișier al documentului: [{ fileId, userId }].
function docTurns(docId) {
  return db
    .prepare('SELECT DISTINCT file_id FROM document_signers WHERE document_id = ? AND signed_at IS NULL AND file_id IS NOT NULL')
    .all(docId)
    .map((r) => ({ fileId: r.file_id, userId: currentSigner(r.file_id) }))
    .filter((t) => t.userId);
}
const turnOf = (fileId) => ({ fileId, userId: currentSigner(fileId) });
// absențele în curs azi, după utilizator (cu înlocuitorul, dacă are cont activ)
const AWAY_SQL = `SELECT a.user_id, a.kind, a.to_date, su.id AS substitute_id, su.full_name AS substitute_name
  FROM absences a LEFT JOIN users su ON su.id = a.substitute_id AND su.active = 1
  WHERE a.from_date <= ? AND a.to_date >= ?`;
function absentToday() {
  const today = localToday();
  const map = new Map();
  for (const { user_id, ...a } of db.prepare(AWAY_SQL + ' ORDER BY a.to_date').all(today, today)) map.set(user_id, a);
  return map;
}
// Cine semnează efectiv când este rândul persoanei: ea însăși sau înlocuitorul ei, dacă este absentă.
function actorOf(userId) {
  if (!userId) return null;
  const today = localToday();
  const a = db.prepare(AWAY_SQL + ' AND a.user_id = ? ORDER BY a.to_date DESC LIMIT 1').get(today, today, userId);
  return a && a.substitute_id ? a.substitute_id : userId;
}
const ABSENCE_KINDS = ['Concediu de odihnă', 'Concediu medical', 'Concediu de studii', 'Concediu fără plată', 'Deplasare', 'Instruire', 'Altele'];

// Fișierele la care persoana este acum la rând să semneze: [{ docId, fileId }].
function signTurnsOf(userId) {
  return db
    .prepare('SELECT document_id, file_id FROM document_signers WHERE user_id = ? AND signed_at IS NULL AND file_id IS NOT NULL')
    .all(userId)
    .filter((r) => currentSigner(r.file_id) === userId)
    .map((r) => ({ docId: r.document_id, fileId: r.file_id }));
}
// Anunță, pentru fiecare document, cine este acum la rând la fișierele date (după o absență, un cont șters…).
function notifyFiles(req, list) {
  const byDoc = new Map();
  for (const t of list) byDoc.set(t.docId, [...(byDoc.get(t.docId) || []), turnOf(t.fileId)]);
  for (const [docId, turns] of byDoc) notifySigners(req, docId, turns).catch((e) => app.log.error(e));
}
const docCount = (list) => new Set(list.map((t) => t.docId)).size;

function saveDocLinks(id, doc, saved) {
  db.prepare('DELETE FROM document_tags WHERE document_id = ?').run(id);
  db.prepare('DELETE FROM document_units WHERE document_id = ?').run(id);
  db.prepare('DELETE FROM document_users WHERE document_id = ?').run(id);
  const t = db.prepare('INSERT INTO document_tags (document_id, tag_id) VALUES (?, ?)');
  const u = db.prepare('INSERT INTO document_units (document_id, unit_id) VALUES (?, ?)');
  const p = db.prepare('INSERT INTO document_users (document_id, user_id) VALUES (?, ?)');
  const f = db.prepare("INSERT INTO document_files (document_id, name, stored, size, created_at) VALUES (?, ?, ?, ?, datetime('now'))");
  doc.tagIds.forEach((x) => t.run(id, x));
  doc.unitIds.forEach((x) => u.run(id, x));
  doc.userIds.forEach((x) => p.run(id, x));
  const keys = new Map(); // „n0” (al câtelea fișier încărcat acum) -> id-ul lui
  saved.forEach((x, i) => keys.set('n' + i, lastId(f.run(id, x.name, x.stored, x.size))));
  saveChains(id, doc.signers, keys);
  if (doc.informare && !originalsOf(id).some((x) => informKind(x.name))) {
    throw fail(400, '„Spre informare” se aplică fișierelor Word sau Excel; documentul nu are niciunul.');
  }
}
const originalsOf = (docId) => db.prepare('SELECT id, name, stored FROM document_files WHERE document_id = ? AND source_id IS NULL AND signed_by_name IS NULL ORDER BY id').all(docId);
// Lanțul fiecărui PDF original. Ordinea din formular este ordinea semnării; cine a semnat deja își păstrează
// semnătura și nu poate fi scos din lanț. Un fișier fără semnatari în formular rămâne fără lanț (în afara
// semnăturilor existente). Doar PDF-urile (verificate și după conținut) pot primi semnatari noi.
function saveChains(docId, signers, keys) {
  const files = originalsOf(docId);
  const byKey = new Map(files.map((x) => ['f' + x.id, x]));
  for (const [k, fid] of keys) byKey.set(k, files.find((x) => x.id === fid));
  const wanted = new Map();
  for (const [k, ids] of Object.entries(signers || {})) {
    const file = byKey.get(k);
    if (!file) throw fail(400, 'Semnatarii indică un fișier care nu aparține documentului.');
    wanted.set(file.id, [...new Set([...(wanted.get(file.id) || []), ...ids])]);
  }
  const sel = db.prepare('SELECT user_id, signed_at FROM document_signers WHERE file_id = ?');
  const del = db.prepare('DELETE FROM document_signers WHERE file_id = ? AND user_id = ?');
  const add = db.prepare('INSERT INTO document_signers (document_id, file_id, user_id, position) VALUES (?, ?, ?, ?)');
  const move = db.prepare('UPDATE document_signers SET position = ? WHERE file_id = ? AND user_id = ?');
  for (const file of files) {
    const want = wanted.get(file.id) || [];
    const current = sel.all(file.id);
    if (want.some((x) => !current.some((c) => c.user_id === x))) {
      if (!isPdf(file.name)) throw fail(400, `Se semnează doar fișierele PDF; „${file.name}” nu este PDF.`);
      if (!contentMatches(path.join(UPLOAD_DIR, file.stored), 'application/pdf')) throw fail(400, `„${file.name}” nu este un fișier PDF valid.`);
    }
    const signed = current.filter((c) => c.signed_at).map((c) => c.user_id);
    const order = [...signed.filter((x) => !want.includes(x)), ...want];
    current.filter((c) => !order.includes(c.user_id)).forEach((c) => del.run(file.id, c.user_id));
    order.forEach((x, i) => (current.some((c) => c.user_id === x) ? move.run(i, file.id, x) : add.run(docId, file.id, x, i)));
  }
}

// Anunță persoanele aflate la rând: `turns` = [{ fileId, userId }]. Fiecare primește un singur e-mail pentru
// document, cu fișierele pe care le are de semnat (și în locul cui, dacă este înlocuitor).
// `req` rămâne în semnătură pentru apelanți; linkul din e-mail nu depinde de cererea curentă (vezi rememberOrigin).
async function notifySigners(req, docId, turns, opts) {
  turns = (turns || []).filter((t) => t && t.userId);
  if (!turns.length) return null;
  const doc = db.prepare('SELECT id, title, number, doc_date, sign_until FROM documents WHERE id = ?').get(docId);
  if (!doc) return null;
  const q = db.prepare('SELECT full_name, email FROM users WHERE id = ? AND active = 1');
  const fileName = db.prepare('SELECT name FROM document_files WHERE id = ?');
  const byActor = new Map();
  for (const t of turns) {
    const actor = actorOf(t.userId);
    const e = byActor.get(actor) || { files: [], behalf: new Set() };
    e.files.push((fileName.get(t.fileId) || {}).name || '');
    if (actor !== t.userId) e.behalf.add((q.get(t.userId) || {}).full_name || '');
    byActor.set(actor, e);
  }
  const users = [...byActor]
    .map(([actor, e]) => {
      const u = q.get(actor);
      return u && { ...u, files: e.files.filter(Boolean), on_behalf: [...e.behalf].filter(Boolean).join(', ') };
    })
    .filter(Boolean);
  return mail.sendSignRequests(doc, users, seenOrigin, opts);
}

// Creează / modifică un document deja validat (readDoc), cu fișierele deja scrise pe disc. Folosite de
// formularul din pagină și de asistenții AI (src/mcp.js); verificarea drepturilor rămâne la apelant.
async function createDocument(req, doc, saved) {
  let id;
  try {
    id = tx(() => {
      const r = db
        .prepare('INSERT INTO documents (title, number, doc_date, description, visibility, informare, review_until, sign_until, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(doc.title, doc.number, doc.doc_date, doc.description, doc.visibility, doc.informare ? 1 : 0, doc.review_until, doc.sign_until, req.user.id);
      saveDocLinks(lastId(r), doc, saved);
      return lastId(r);
    });
  } catch (e) {
    removeStored(saved.map((f) => f.stored));
    throw e;
  }
  // după salvare fișierele aparțin documentului: o eroare la e-mail nu trebuie să le mai șteargă
  audit(req, 'document adăugat', `#${id} ${doc.title}${chainSummary(id)}`);
  return { id, mail: await notifySigners(req, id, docTurns(id)) };
}
// pentru jurnal: „; semnare: a.pdf (Ion, Maria), b.pdf (Elena)”
function chainSummary(docId) {
  const rows = db
    .prepare('SELECT f.name, u.full_name FROM document_signers s JOIN document_files f ON f.id = s.file_id JOIN users u ON u.id = s.user_id WHERE s.document_id = ? ORDER BY f.id, s.position')
    .all(docId);
  const by = new Map();
  for (const r of rows) by.set(r.name, [...(by.get(r.name) || []), r.full_name]);
  return by.size ? '; semnare: ' + [...by].map(([n, p]) => `${n} (${p.join(', ')})`).join(', ') : '';
}
// fișierele de pe disc ale unui fișier original: el, versiunile anterioare, versiunile semnate și contribuțiile
function storedOf(fileId) {
  const f = db.prepare('SELECT stored FROM document_files WHERE id = ?').get(fileId);
  return [
    ...(f ? [f.stored] : []),
    ...versionsStored(fileId),
    ...db.prepare('SELECT stored FROM document_files WHERE source_id = ?').all(fileId).map((r) => r.stored),
    ...db.prepare('SELECT stored FROM file_contributions WHERE file_id = ? AND stored IS NOT NULL').all(fileId).map((r) => r.stored),
  ];
}
async function updateDocument(req, id, doc, saved) {
  const removed = [];
  const before = new Map(docTurns(id).map((t) => [t.fileId, actorOf(t.userId)]));
  try {
    tx(() => {
      // un termen nou de semnare repornește reamintirile automate
      db.prepare(
        "UPDATE documents SET title = ?, number = ?, doc_date = ?, description = ?, visibility = ?, informare = ?, review_until = ?, sign_reminded = CASE WHEN sign_until = ? THEN sign_reminded ELSE '' END, sign_until = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(doc.title, doc.number, doc.doc_date, doc.description, doc.visibility, doc.informare ? 1 : 0, doc.review_until, doc.sign_until, doc.sign_until, id);
      // un fișier semnat (chiar și de o singură persoană) nu se mai poate elimina: semnăturile ar dispărea
      const q = db.prepare('SELECT name FROM document_files WHERE id = ? AND document_id = ? AND source_id IS NULL AND signed_by_name IS NULL');
      for (const fid of doc.removeFileIds) {
        const f = q.get(fid, id);
        if (!f) continue;
        if (db.prepare('SELECT 1 FROM document_signers WHERE file_id = ? AND signed_at IS NOT NULL').get(fid)) {
          throw fail(400, `„${f.name}” a fost deja semnat și nu mai poate fi eliminat.`);
        }
        removed.push(...storedOf(fid));
        db.prepare('DELETE FROM document_files WHERE id = ?').run(fid);
        delete doc.signers['f' + fid]; // lanțul lui dispare odată cu fișierul
      }
      saveDocLinks(id, doc, saved);
    });
  } catch (e) {
    removeStored(saved.map((f) => f.stored));
    throw e;
  }
  removeStored(removed);
  audit(req, 'document modificat', `#${id} ${doc.title}${chainSummary(id)}`);
  // e-mail doar pentru fișierele la care s-a schimbat persoana aflată la rând
  const changed = docTurns(id).filter((t) => before.get(t.fileId) !== actorOf(t.userId));
  return { ok: true, mail: changed.length ? await notifySigners(req, id, changed) : null };
}

// Grupează rândurile după document; elimină coloana document_id din fiecare rând.
function byDocument(rows, pick = (r) => r) {
  const map = new Map();
  for (const { document_id, ...r } of rows) {
    if (!map.has(document_id)) map.set(document_id, []);
    map.get(document_id).push(pick(r));
  }
  return map;
}

// Lista completă se citește cu câte o singură interogare pe tabel (nu câte cinci pentru fiecare document),
// ca pagina să rămână rapidă și cu mii de documente.
function listDocuments(user, onlyId = null) {
  const acc = accessClause(user);
  const rows = db
    .prepare(
      `SELECT d.id, d.title, d.number, d.doc_date, d.description, d.visibility, d.informare, d.review_until, d.sign_until, d.created_by, d.created_at,
              a.full_name AS author,
              EXISTS (SELECT 1 FROM document_seen s WHERE s.document_id = d.id AND s.user_id = ?) AS seen,
              EXISTS (SELECT 1 FROM document_favorites f WHERE f.document_id = d.id AND f.user_id = ?) AS fav
       FROM documents d LEFT JOIN users a ON a.id = d.created_by
       WHERE ${acc.sql}${onlyId ? ' AND d.id = ?' : ''}
       ORDER BY d.doc_date DESC, d.id DESC`
    )
    .all(user.id, user.id, ...acc.params, ...(onlyId ? [onlyId] : []));
  if (!rows.length) return [];
  const away = absentToday();
  // pentru un singur document (asistenții AI) se citesc doar rândurile lui
  const only = (col) => (onlyId ? ` WHERE ${col} = ?` : '');
  const args = onlyId ? [onlyId] : [];
  const signers = byDocument(
    db
      .prepare(`SELECT s.document_id, s.file_id, s.user_id AS id, u.full_name AS name, u.active, s.signed_at, s.signed_by_name FROM document_signers s JOIN users u ON u.id = s.user_id${only('s.document_id')} ORDER BY s.file_id, s.position, s.user_id`)
      .all(...args),
    (r) => ({ ...r, active: !!r.active, absent: away.get(r.id) || null })
  );
  const tags = byDocument(db.prepare(`SELECT document_id, tag_id FROM document_tags${only('document_id')}`).all(...args), (r) => r.tag_id);
  const units = byDocument(db.prepare(`SELECT document_id, unit_id FROM document_units${only('document_id')}`).all(...args), (r) => r.unit_id);
  const users = byDocument(db.prepare(`SELECT document_id, user_id FROM document_users${only('document_id')}`).all(...args), (r) => r.user_id);
  const files = byDocument(
    db
      .prepare(
        `SELECT document_id, id, name, size, signed_by, signed_by_name, source_id, created_at, version, edited_by_name, edited_at, refused_at, refused_by, refused_by_name, refuse_reason
         FROM document_files${only('document_id')} ORDER BY id`
      )
      .all(...args)
  );
  const contributions = byDocument(
    db.prepare(`SELECT document_id, id, file_id, user_id, user_name, name, size, comment, created_at FROM file_contributions${only('document_id')} ORDER BY id`).all(...args)
  );
  // absent fără înlocuitor: nu este așteptat (trece la final)
  const skipped = (s) => s.absent && !s.absent.substitute_id;
  return rows.map(({ seen, fav, ...d }) => {
    const sig = signers.get(d.id) || [];
    const all = files.get(d.id) || [];
    const contribs = contributions.get(d.id) || [];
    // fișierele originale, fiecare cu lanțul lui, ultima versiune semnată și contribuțiile de la informare
    const originals = all
      .filter((f) => !f.source_id && !f.signed_by_name)
      .map(({ refused_at, refused_by, refused_by_name, refuse_reason, source_id, signed_by, signed_by_name, ...f }) => {
        const chain = sig.filter((s) => s.file_id === f.id).map(({ file_id, ...s }) => s);
        // semnarea refuzată: lanțul fișierului stă până când autorul îl repune în circulație
        const turn = refused_at ? null : chain.find((s) => !s.signed_at && !skipped(s)) || chain.find((s) => !s.signed_at);
        const actor = turn ? (turn.absent && turn.absent.substitute_id) || turn.id : null;
        const mine = chain.find((s) => s.id === user.id);
        const versions = all.filter((v) => v.source_id === f.id);
        const last = versions[versions.length - 1];
        return {
          ...f,
          pdf: isPdf(f.name),
          kind: informKind(f.name),
          signers: chain,
          signTurn: turn ? turn.id : null,
          // cine semnează acum: semnatarul aflat la rând sau înlocuitorul lui
          signActor: actor,
          // 'pending' = este rândul meu (sau semnez ca înlocuitor); 'waiting' = aștept să semneze cei dinaintea mea
          mySign: actor === user.id ? 'pending' : mine ? (mine.signed_at ? 'signed' : 'waiting') : null,
          refusal: refused_at ? { at: refused_at, by: refused_by, name: refused_by_name || '', reason: refuse_reason } : null,
          signed: last ? { id: last.id, name: last.name, size: last.size, signed_by_name: last.signed_by_name, created_at: last.created_at } : null,
          contributions: contribs.filter((c) => c.file_id === f.id).map(({ file_id, ...c }) => c),
        };
      });
    const states = originals.map((f) => f.mySign);
    return {
      ...d,
      informare: !!d.informare,
      fav: !!fav,
      // toate semnăturile cerute, din toate fișierele (pentru totaluri); detaliile sunt pe fiecare fișier
      signers: sig,
      mySign: states.includes('pending') ? 'pending' : states.includes('waiting') ? 'waiting' : states.includes('signed') ? 'signed' : null,
      signActors: [...new Set(originals.map((f) => f.signActor).filter(Boolean))],
      refused: originals.filter((f) => f.refusal).length,
      canDelete: canDelete(user, d, sig),
      // „nevăzut” = document al altcuiva, apărut după crearea contului și încă nedeschis
      unseen: !seen && d.created_by !== user.id && d.created_at >= user.created_at,
      tagIds: tags.get(d.id) || [],
      unitIds: units.get(d.id) || [],
      userIds: users.get(d.id) || [],
      files: originals,
      canEdit: canEdit(user, d),
      informOpen: informOpen(d),
    };
  });
}

const markSeen = (userId, docId) => db.prepare('INSERT OR IGNORE INTO document_seen (user_id, document_id) VALUES (?, ?)').run(userId, docId);
function accessibleDoc(user, id) {
  const acc = accessClause(user);
  return db.prepare(`SELECT d.id, d.created_by FROM documents d WHERE d.id = ? AND ${acc.sql}`).get(id, ...acc.params);
}

// Accesul asistenților AI (MCP, src/mcp.js) este oprit până când administratorul îl pornește în „Setări”.
const mcpEnabled = () => db.prepare("SELECT value FROM settings WHERE key = 'mcp_enabled'").get()?.value === '1';
const MAX_TOKENS_PER_USER = 10;

const INLINE_TYPES = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
// Primii octeți ai fiecărui tip deschis în browser: un fișier se deschide în browser doar dacă și conținutul,
// nu doar numele, este într-adevăr PDF, PNG sau JPEG. Altfel se descarcă.
const MAGIC = { 'application/pdf': [0x25, 0x50, 0x44, 0x46], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/jpeg': [0xff, 0xd8, 0xff] };
function contentMatches(file, type) {
  const want = MAGIC[type];
  if (!want) return false;
  const buf = Buffer.alloc(want.length);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, buf, 0, want.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  return want.every((b, i) => buf[i] === b);
}
const disposition = (kind, name) => `${kind}; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`;

/**
 * Trimite un fișier încărcat. Acceptă cereri parțiale (Range): vizualizatorul PDF al browserului cere fișierele
 * mari pe bucăți, așa că prima pagină apare fără să aștepte tot fișierul. Întoarce `true` pentru cererea care
 * începe fișierul (cea care merită consemnată în jurnal), `false` pentru bucățile următoare.
 */
function sendStored(req, reply, file, name, { inline = false } = {}) {
  const size = fs.statSync(file).size;
  const type = inline ? INLINE_TYPES[path.extname(name).toLowerCase()] : null;
  const showInline = !!type && !req.query.download && contentMatches(file, type);
  reply.type(showInline ? type : 'application/octet-stream').header('Content-Disposition', disposition(showInline ? 'inline' : 'attachment', name));
  reply.header('Accept-Ranges', 'bytes');
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  if (!m || size === 0 || (m[1] === '' && m[2] === '')) {
    reply.header('Content-Length', size);
    reply.send(fs.createReadStream(file));
    return true;
  }
  const start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
  const end = m[1] !== '' && m[2] !== '' ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start >= size || start > end) {
    reply.code(416).header('Content-Range', `bytes */${size}`).send();
    return false;
  }
  reply.code(206).header('Content-Range', `bytes ${start}-${end}/${size}`).header('Content-Length', end - start + 1);
  reply.send(fs.createReadStream(file, { start, end }));
  return start === 0;
}
const isPdf = (name) => path.extname(name).toLowerCase() === '.pdf';

// ---------- pluginuri ----------
app.register(require('@fastify/cookie'));
app.register(require('@fastify/multipart'), { limits: { fileSize: MAX_FILE, files: 10, fields: 5, fieldSize: 200000 } });
app.register(require('@fastify/static'), { root: path.join(__dirname, '..', 'public') });

// Apărare suplimentară împotriva CSRF (pe lângă cookie-ul SameSite=Strict): cererile care modifică
// date trebuie să vină de pe aceeași origine. Un alt site, chiar de pe un subdomeniu vecin, este refuzat.
app.addHook('onRequest', async (req) => {
  if (req.method === 'GET' || req.method === 'HEAD') return;
  const origin = req.headers.origin;
  if (!origin) return; // clienții care nu sunt browsere nu trimit Origin și nici cookie-uri furate
  let host = '';
  try {
    host = new URL(origin).host;
  } catch {}
  if (host !== req.headers.host && host !== req.host) throw fail(403, 'Cerere refuzată: origine necunoscută.');
});

// Vue compilează șabloanele în browser, de aceea este nevoie de 'unsafe-eval'; restul este blocat.
// connect-src permite, în plus, doar puntea locală FleetView (tava), prin care se face semnarea
// cu tokenul: browserul nu mai contactează MoldSign direct, ci agentul FleetView de pe calculator.
const SIGN_BRIDGE_ORIGIN = 'http://127.0.0.1:48625';
const CSP = `default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ${SIGN_BRIDGE_ORIGIN}; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`;
app.addHook('onSend', async (req, reply) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('X-Frame-Options', 'DENY');
  reply.header('Referrer-Policy', 'same-origin');
  reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  reply.header('Cross-Origin-Opener-Policy', 'same-origin');
  reply.header('Cross-Origin-Resource-Policy', 'same-origin');
  if (isHttps(req)) reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  // fișierele descărcate nu primesc CSP-ul aplicației: vizualizatorul PDF al browserului are nevoie de propriile resurse
  if (!req.url.startsWith('/api/files/')) reply.header('Content-Security-Policy', CSP);
});

app.setErrorHandler((err, req, reply) => {
  if (err.code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error: 'Fișierul depășește limita de 50 MB.' });
  if (err.code === 'FST_FILES_LIMIT') return reply.code(413).send({ error: 'Cel mult 10 fișiere la o încărcare.' });
  if (err.code === 'FST_FIELDS_LIMIT' || err.code === 'FST_PARTS_LIMIT') return reply.code(413).send({ error: 'Formularul conține prea multe câmpuri.' });
  if (err.code === 'FST_INVALID_MULTIPART_CONTENT_TYPE') return reply.code(400).send({ error: 'Formularul trebuie trimis ca multipart/form-data.' });
  if (err.code === 'FST_ERR_CTP_BODY_TOO_LARGE') return reply.code(413).send({ error: 'Cererea este prea mare.' });
  const code = err.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 500;
  if (code >= 500) req.log.error(err);
  reply.code(code).send({ error: err.expose ? err.message : code >= 500 ? 'Eroare internă de server.' : 'Cerere invalidă.' });
});
app.setNotFoundHandler((req, reply) => reply.code(404).send({ error: 'Pagina sau resursa nu există.' }));

// ---------- rute ----------
app.register(async (app) => {
  // Vue este servit local (fără CDN), ca aplicația să funcționeze și într-o rețea internă.
  const vueFile = fs.readFileSync(require.resolve('vue/dist/vue.esm-browser.prod.js'));
  app.get('/vendor/vue.js', (req, reply) => reply.type('text/javascript; charset=utf-8').header('Cache-Control', 'public, max-age=86400').send(vueFile));

  // --- sesiune ---
  app.post('/api/login', async (req, reply) => {
    const username = str(req.body?.username, 40).toLowerCase();
    const password = String(req.body?.password ?? '').slice(0, 200);
    const userKey = req.ip + '|' + username;
    const ipKey = 'ip|' + req.ip;
    if (isBlocked(userKey) || isBlocked(ipKey)) throw fail(429, 'Prea multe încercări. Reîncercați peste câteva minute.');
    const user = db.prepare('SELECT id, pass_hash, active FROM users WHERE username = ?').get(username);
    const ok = checkPassword(password, user ? user.pass_hash : DUMMY_HASH);
    if (!user || !user.active || !ok) {
      recordFail(userKey, 8);
      recordFail(ipKey, 60);
      audit(req, 'autentificare eșuată', '', username);
      throw fail(401, 'Utilizator sau parolă incorectă.');
    }
    loginFails.delete(userKey);
    audit(req, 'autentificare', '', username);
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha(token), user.id, Date.now() + SESSION_MS);
    setSessionCookie(req, reply, token);
    return { ok: true };
  });

  app.post('/api/logout', async (req, reply) => {
    if (req.cookies.sid) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(req.cookies.sid));
    reply.clearCookie('sid', { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', { preHandler: requireUser, config: { allowMustChange: true } }, async (req) => ({ ...req.user, mailEnabled: mail.enabled() }));

  app.post('/api/password', { preHandler: requireUser, config: { allowMustChange: true } }, async (req) => {
    // o sesiune lăsată deschisă nu trebuie să permită ghicirea parolei la nesfârșit
    const key = 'pw|' + req.user.id;
    if (isBlocked(key)) throw fail(429, 'Prea multe încercări. Reîncercați peste câteva minute.');
    const current = String(req.body?.current ?? '').slice(0, 200);
    const row = db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(req.user.id);
    if (!checkPassword(current, row.pass_hash)) {
      recordFail(key, 8);
      throw fail(400, 'Parola curentă este incorectă.');
    }
    loginFails.delete(key);
    const next = readPassword(req.body?.next);
    if (next === current) throw fail(400, 'Parola nouă trebuie să difere de cea curentă.');
    db.prepare('UPDATE users SET pass_hash = ?, must_change = 0 WHERE id = ?').run(hashPassword(next), req.user.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(req.user.id, sha(req.cookies.sid));
    // parola schimbată (poate din cauza unei compromiteri): jetoanele AI create până acum se revocă
    db.prepare('DELETE FROM api_tokens WHERE user_id = ?').run(req.user.id);
    dropSignTokens(req.user.id);
    // parola inițială generată la instalare nu mai este valabilă, deci fișierul cu ea dispare
    if (req.user.username === 'admin') fs.rm(INITIAL_PASSWORD_FILE, { force: true }, () => {});
    audit(req, 'parolă schimbată');
    return { ok: true };
  });

  // --- jetoane de acces pentru asistenții AI (MCP) ---
  // Fiecare utilizator își gestionează propriile jetoane; administratorul le vede pe toate și le poate revoca.
  const tokenCols = 't.id, t.name, t.can_write, t.created_at, t.expires_at, t.last_used_at';
  const mcpUrl = (req) => `${String(mail.getSettings().app_url || `${req.protocol}://${req.host}`).replace(/\/+$/, '')}/api/mcp`;
  app.get('/api/tokens', { preHandler: requireUser }, async (req) => ({
    enabled: mcpEnabled(),
    url: mcpUrl(req),
    tokens: db.prepare(`SELECT ${tokenCols} FROM api_tokens t WHERE t.user_id = ? AND t.expires_at > datetime('now') ORDER BY t.id DESC`).all(req.user.id),
    all:
      req.user.role === 'admin'
        ? db
            .prepare(`SELECT ${tokenCols}, u.full_name, u.username FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.expires_at > datetime('now') ORDER BY t.id DESC`)
            .all()
        : undefined,
  }));
  app.post('/api/tokens', { preHandler: requireUser }, async (req) => {
    if (!mcpEnabled()) throw fail(403, 'Accesul asistenților AI este dezactivat de administrator.');
    const name = str(req.body?.name, 80);
    if (!name) throw fail(400, 'Dați jetonului un nume (ex. „Claude pe laptop”).');
    const days = Number(req.body?.days) || 90;
    if (!Number.isInteger(days) || days < 1 || days > 365) throw fail(400, 'Valabilitatea este între 1 și 365 de zile.');
    // un angajat fără drept de editare nu are ce modifica prin asistent (în afară de „văzut”)
    const canWrite = req.body?.can_write === true ? 1 : 0;
    db.prepare("DELETE FROM api_tokens WHERE expires_at <= datetime('now')").run();
    if (db.prepare('SELECT COUNT(*) AS n FROM api_tokens WHERE user_id = ?').get(req.user.id).n >= MAX_TOKENS_PER_USER) {
      throw fail(400, `Cel mult ${MAX_TOKENS_PER_USER} jetoane active. Revocați unul înainte.`);
    }
    const token = 'ansc_' + crypto.randomBytes(32).toString('base64url');
    const id = lastId(
      db
        .prepare("INSERT INTO api_tokens (user_id, name, token_hash, can_write, expires_at) VALUES (?, ?, ?, ?, datetime('now', ?))")
        .run(req.user.id, name, sha(token), canWrite, `+${days} days`)
    );
    audit(req, 'jeton AI creat', `${name} (${canWrite ? 'citire și modificare' : 'doar citire'}, ${days} zile)`);
    // jetonul se arată o singură dată; în baza de date rămâne doar amprenta lui
    return { id, token, url: mcpUrl(req) };
  });
  app.delete('/api/tokens/:id', { preHandler: requireUser }, async (req) => {
    const id = paramId(req);
    const t = db.prepare('SELECT t.name, t.user_id, u.username FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.id = ?').get(id);
    if (!t || (t.user_id !== req.user.id && req.user.role !== 'admin')) throw fail(404, 'Jetonul nu a fost găsit.');
    db.prepare('DELETE FROM api_tokens WHERE id = ?').run(id);
    audit(req, 'jeton AI revocat', t.user_id === req.user.id ? t.name : `${t.name} (al lui ${t.username})`);
    return { ok: true };
  });

  // --- organigramă și lista angajaților (vizibile tuturor angajaților) ---
  app.get('/api/directory', { preHandler: requireUser }, async (req) => ({
    units: db.prepare('SELECT id, name, type, parent_id, sort FROM units ORDER BY sort, name').all(),
    users: db.prepare('SELECT id, full_name, position, email, phone, unit_id FROM users WHERE active = 1 ORDER BY full_name').all(),
    // absențele în curs și cele programate; observația o vede doar administratorul
    absences: db
      .prepare('SELECT id, user_id, kind, from_date, to_date, note, substitute_id FROM absences WHERE to_date >= ? ORDER BY from_date, id')
      .all(localToday())
      .map((a) => (req.user.role === 'admin' ? a : { ...a, note: '' })),
    absenceKinds: ABSENCE_KINDS,
    today: localToday(),
  }));

  // --- absențe (admin) ---
  // Când o absență începe azi sau se anulează, rândul la semnare se poate muta: anunțăm noul semnatar.
  function signTurnsAround(userId, change) {
    const files = db
      .prepare('SELECT DISTINCT document_id, file_id FROM document_signers WHERE user_id = ? AND signed_at IS NULL AND file_id IS NOT NULL')
      .all(userId);
    const before = new Map(files.map((r) => [r.file_id, actorOf(currentSigner(r.file_id))]));
    change();
    return files.filter((r) => actorOf(currentSigner(r.file_id)) !== before.get(r.file_id)).map((r) => ({ docId: r.document_id, fileId: r.file_id }));
  }
  function absenceLabel(a) {
    const name = (id) => (db.prepare('SELECT full_name FROM users WHERE id = ?').get(id) || { full_name: '#' + id }).full_name;
    const ro = (d) => d.split('-').reverse().join('.');
    return `${name(a.user_id)}: ${a.kind}, ${ro(a.from_date)} – ${ro(a.to_date)}${a.substitute_id ? ', înlocuit de ' + name(a.substitute_id) : ''}`;
  }
  app.post('/api/absences', { preHandler: requireAdmin }, async (req) => {
    const b = req.body || {};
    const userId = Number(b.user_id);
    if (!Number.isInteger(userId) || !db.prepare('SELECT 1 FROM users WHERE id = ?').get(userId)) throw fail(400, 'Angajatul nu a fost găsit.');
    const kind = ABSENCE_KINDS.includes(b.kind) ? b.kind : null;
    if (!kind) throw fail(400, 'Alegeți tipul absenței.');
    const from = String(b.from_date || '');
    const to = String(b.to_date || '');
    if (!validDate(from) || !validDate(to)) throw fail(400, 'Indicați datele de început și de sfârșit ale absenței.');
    if (to < from) throw fail(400, 'Data de sfârșit nu poate fi înaintea datei de început.');
    if (to < localToday()) throw fail(400, 'Absența s-a încheiat deja; indicați o perioadă actuală sau viitoare.');
    const note = str(b.note, 300);
    const sub = idOrNull(b.substitute_id);
    if (sub !== null && (sub === userId || !db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1').get(sub))) {
      throw fail(400, 'Înlocuitorul trebuie să fie alt angajat, cu cont activ.');
    }
    let id;
    const moved = signTurnsAround(userId, () => {
      id = lastId(
        db.prepare('INSERT INTO absences (user_id, kind, from_date, to_date, note, substitute_id) VALUES (?, ?, ?, ?, ?, ?)').run(userId, kind, from, to, note, sub)
      );
    });
    audit(req, 'absență adăugată', absenceLabel({ user_id: userId, kind, from_date: from, to_date: to, substitute_id: sub }));
    notifyFiles(req, moved);
    return { id, movedDocs: docCount(moved) };
  });
  app.delete('/api/absences/:id', { preHandler: requireAdmin }, async (req) => {
    const id = paramId(req);
    const old = db.prepare('SELECT user_id, kind, from_date, to_date, substitute_id FROM absences WHERE id = ?').get(id);
    if (!old) throw fail(404, 'Absența nu a fost găsită.');
    const moved = signTurnsAround(old.user_id, () => db.prepare('DELETE FROM absences WHERE id = ?').run(id));
    audit(req, 'absență anulată', absenceLabel(old));
    notifyFiles(req, moved);
    return { ok: true, movedDocs: docCount(moved) };
  });

  app.post('/api/units', { preHandler: requireAdmin }, async (req) => {
    const u = readUnit(req.body || {}, null);
    const r = db.prepare('INSERT INTO units (name, type, parent_id, sort) VALUES (?, ?, ?, ?)').run(u.name, u.type, u.parent_id, u.sort);
    audit(req, 'subdiviziune adăugată', u.name);
    return { id: lastId(r) };
  });
  app.put('/api/units/:id', { preHandler: requireAdmin }, async (req) => {
    const id = paramId(req);
    const u = readUnit(req.body || {}, id);
    const r = db.prepare('UPDATE units SET name = ?, type = ?, parent_id = ?, sort = ? WHERE id = ?').run(u.name, u.type, u.parent_id, u.sort, id);
    if (!r.changes) throw fail(404, 'Subdiviziunea nu a fost găsită.');
    audit(req, 'subdiviziune modificată', u.name);
    return { ok: true };
  });
  app.delete('/api/units/:id', { preHandler: requireAdmin }, async (req) => {
    const id = paramId(req);
    if (db.prepare('SELECT 1 FROM units WHERE parent_id = ?').get(id)) throw fail(400, 'Mutați sau ștergeți mai întâi subdiviziunile din subordine.');
    if (db.prepare('SELECT 1 FROM users WHERE unit_id = ?').get(id)) throw fail(400, 'Mutați mai întâi angajații din această subdiviziune.');
    const old = db.prepare('SELECT name FROM units WHERE id = ?').get(id);
    const r = db.prepare('DELETE FROM units WHERE id = ?').run(id);
    if (!r.changes) throw fail(404, 'Subdiviziunea nu a fost găsită.');
    audit(req, 'subdiviziune ștearsă', old.name);
    return { ok: true };
  });

  // --- utilizatori (admin) ---
  app.get('/api/users', { preHandler: requireAdmin }, async () =>
    db.prepare('SELECT id, username, full_name, position, email, phone, unit_id, role, active, must_change FROM users ORDER BY full_name').all()
  );
  app.post('/api/users', { preHandler: requireAdmin }, async (req) => {
    const body = req.body || {};
    const u = readUser(body);
    const password = readPassword(body.password);
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(u.username)) throw fail(400, 'Acest nume de utilizator există deja.');
    const r = db
      .prepare('INSERT INTO users (username, full_name, position, email, phone, unit_id, role, active, pass_hash, must_change) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)')
      .run(u.username, u.full_name, u.position, u.email, u.phone, u.unit_id, u.role, u.active, hashPassword(password));
    audit(req, 'utilizator creat', `${u.username} (${u.role})`);
    return { id: lastId(r) };
  });

  // --- import în masă: angajați + organigramă ---
  // Primește rândurile citite din CSV în browser: { rows: [{ full_name, username, email, phone, position,
  // path: [denumiri de subdiviziuni, de sus în jos] }], parent_id, dry_run }.
  // Subdiviziunile se caută după denumire (fără diacritice și majuscule) și se creează doar cele care
  // lipsesc; conturile existente (același utilizator sau e-mail) rămân neatinse. Conturile noi au rolul
  // „user” și o parolă temporară, care trebuie schimbată la prima autentificare. Cu dry_run nu se
  // salvează nimic: răspunsul arată doar ce s-ar întâmpla.
  app.post('/api/admin/import-people', { preHandler: requireAdmin }, async (req) => {
    const body = req.body || {};
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, 2000) : [];
    if (!rows.length) throw fail(400, 'Fișierul nu conține angajați.');
    const rootId = idOrNull(body.parent_id);
    if (rootId !== null && !unitMap().has(rootId)) throw fail(400, 'Subdiviziunea superioară nu există.');
    const dryRun = body.dry_run === true;

    const norm = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
    const typeOf = (name) => {
      const n = norm(name);
      if (n.startsWith('conducere')) return 'Conducere';
      if (n.startsWith('directi')) return 'Direcție';
      if (n.startsWith('serviciu')) return 'Serviciu';
      if (n.startsWith('secti')) return 'Secție';
      return '';
    };
    const result = { units: [], created: [], skipped: [], dry_run: dryRun };
    const ROLLBACK = new Error('rollback');

    try {
      tx(() => {
        const byName = new Map(); // denumire normalizată -> subdiviziuni
        for (const u of db.prepare('SELECT id, name, parent_id FROM units').all()) {
          const k = norm(u.name);
          byName.set(k, [...(byName.get(k) || []), u]);
        }
        const resolved = new Map(); // calea normalizată -> id
        const insertUnit = db.prepare('INSERT INTO units (name, type, parent_id, sort) VALUES (?, ?, ?, 0)');
        const resolve = (path) => {
          let parent = rootId;
          let key = '';
          for (const raw of path) {
            const name = str(raw, 200);
            if (!name) continue;
            key += '\u0001' + norm(name);
            if (resolved.has(key)) {
              parent = resolved.get(key);
              continue;
            }
            const same = byName.get(norm(name)) || [];
            // aceeași denumire sub același părinte; altfel o denumire unică oriunde în organigramă
            const hit = same.find((u) => u.parent_id === parent) || (same.length === 1 ? same[0] : null);
            let id;
            if (hit) id = hit.id;
            else {
              id = lastId(insertUnit.run(name, typeOf(name), parent));
              byName.set(norm(name), [...same, { id, name, parent_id: parent }]);
              result.units.push(name);
            }
            resolved.set(key, id);
            parent = id;
          }
          return parent;
        };

        const insertUser = db.prepare(
          "INSERT INTO users (username, full_name, position, email, phone, unit_id, role, active, pass_hash, must_change) VALUES (?, ?, ?, ?, ?, ?, 'user', 1, ?, 1)"
        );
        rows.forEach((row, i) => {
          const line = i + 1;
          const name = str(row && row.full_name, 150);
          let u;
          try {
            u = readUser({ ...(row || {}), role: 'user', unit_id: null, active: true });
          } catch (e) {
            result.skipped.push({ line, name, reason: e.message });
            return;
          }
          if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(u.username)) {
            result.skipped.push({ line, name, reason: `utilizatorul „${u.username}” există deja` });
            return;
          }
          if (u.email && db.prepare('SELECT 1 FROM users WHERE lower(email) = lower(?)').get(u.email)) {
            result.skipped.push({ line, name, reason: `adresa ${u.email} este deja folosită` });
            return;
          }
          const path = Array.isArray(row.path) ? row.path.slice(0, 10) : [];
          const unitId = resolve(path);
          const password = dryRun ? '' : tempPassword();
          insertUser.run(u.username, u.full_name, u.position, u.email, u.phone, unitId, dryRun ? '-' : hashPassword(password));
          result.created.push({ line, username: u.username, full_name: u.full_name, email: u.email, unit: path.map((p) => str(p, 200)).filter(Boolean).join(' › '), password });
        });
        if (dryRun) throw ROLLBACK;
      });
    } catch (e) {
      if (e !== ROLLBACK) throw e;
    }

    if (!dryRun && (result.created.length || result.units.length)) {
      audit(
        req,
        'import angajați',
        `${result.created.length} utilizatori (${result.created.map((c) => c.username).join(', ').slice(0, 1500)}), ${result.units.length} subdiviziuni noi`
      );
    }
    return result;
  });
  app.put('/api/users/:id', { preHandler: requireAdmin }, async (req) => {
    const id = paramId(req);
    const body = req.body || {};
    const old = db.prepare('SELECT id, role, active FROM users WHERE id = ?').get(id);
    if (!old) throw fail(404, 'Utilizatorul nu a fost găsit.');
    const u = readUser(body);
    const password = body.password ? readPassword(body.password) : null;
    if (id === req.user.id && !u.active) throw fail(400, 'Nu vă puteți dezactiva propriul cont.');
    if (db.prepare('SELECT 1 FROM users WHERE username = ? AND id <> ?').get(u.username, id)) throw fail(400, 'Acest nume de utilizator există deja.');
    if (old.role === 'admin' && old.active && (u.role !== 'admin' || !u.active) && !activeAdminsExcept(id)) {
      throw fail(400, 'Trebuie să rămână cel puțin un administrator activ.');
    }
    const turns = u.active ? [] : signTurnsOf(id);
    tx(() => {
      db.prepare('UPDATE users SET username = ?, full_name = ?, position = ?, email = ?, phone = ?, unit_id = ?, role = ?, active = ? WHERE id = ?').run(
        u.username, u.full_name, u.position, u.email, u.phone, u.unit_id, u.role, u.active, id
      );
      if (password) db.prepare('UPDATE users SET pass_hash = ?, must_change = 1 WHERE id = ?').run(hashPassword(password), id);
      // parolă resetată sau cont dezactivat: sesiunile vechi nu mai sunt valabile
      if ((password && id !== req.user.id) || !u.active) {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
        db.prepare('DELETE FROM api_tokens WHERE user_id = ?').run(id);
        dropSignTokens(id);
      }
    });
    audit(req, 'utilizator modificat', `${u.username} (${u.role}${u.active ? '' : ', dezactivat'}${password ? ', parolă resetată' : ''})`);
    return { ok: true, blockedDocs: docCount(turns) };
  });
  app.delete('/api/users/:id', { preHandler: requireAdmin }, async (req) => {
    const id = paramId(req);
    if (id === req.user.id) throw fail(400, 'Nu vă puteți șterge propriul cont.');
    const old = db.prepare('SELECT username, role, active FROM users WHERE id = ?').get(id);
    if (!old) throw fail(404, 'Utilizatorul nu a fost găsit.');
    if (old.role === 'admin' && old.active && !activeAdminsExcept(id)) throw fail(400, 'Trebuie să rămână cel puțin un administrator activ.');
    // Cine a semnat deja rămâne în istoricul semnăturilor; contul se poate doar dezactiva.
    if (db.prepare('SELECT 1 FROM document_signers WHERE user_id = ? AND signed_at IS NOT NULL').get(id)) {
      throw fail(400, 'Această persoană a semnat documente, iar semnăturile ei trebuie să rămână în istoric. Dezactivați contul în loc să îl ștergeți.');
    }
    const turns = signTurnsOf(id);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    dropSignTokens(id);
    audit(req, 'utilizator șters', old.username);
    // fișierele la care era rândul acestei persoane trec la următorul semnatar, care trebuie anunțat
    notifyFiles(req, turns);
    return { ok: true };
  });

  // --- categorii și etichete ---
  app.get('/api/categories', { preHandler: requireUser }, async () => {
    const tags = db.prepare('SELECT id, category_id, name FROM tags ORDER BY name').all();
    return db
      .prepare('SELECT id, name, color, sort FROM categories ORDER BY sort, name')
      .all()
      .map((c) => ({ ...c, tags: tags.filter((t) => t.category_id === c.id) }));
  });
  const readCategory = (body) => {
    const name = str(body.name, 80);
    if (!name) throw fail(400, 'Introduceți denumirea categoriei.');
    const color = /^#[0-9a-fA-F]{6}$/.test(body.color) ? body.color : '#1d4e89';
    return { name, color, sort: Number.isInteger(Number(body.sort)) ? Number(body.sort) : 0 };
  };
  app.post('/api/categories', { preHandler: requireAdmin }, async (req) => {
    const c = readCategory(req.body || {});
    const max = db.prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM categories').get().n;
    const id = lastId(db.prepare('INSERT INTO categories (name, color, sort) VALUES (?, ?, ?)').run(c.name, c.color, max));
    audit(req, 'categorie adăugată', c.name);
    return { id };
  });
  app.put('/api/categories/:id', { preHandler: requireAdmin }, async (req) => {
    const c = readCategory(req.body || {});
    const r = db.prepare('UPDATE categories SET name = ?, color = ?, sort = ? WHERE id = ?').run(c.name, c.color, c.sort, paramId(req));
    if (!r.changes) throw fail(404, 'Categoria nu a fost găsită.');
    audit(req, 'categorie modificată', c.name);
    return { ok: true };
  });
  // Ordinea categoriilor (în bara laterală, formulare și pagina de categorii): lista completă de id-uri, în noua ordine.
  app.post('/api/categories/order', { preHandler: requireAdmin }, async (req) => {
    const ids = idList(req.body?.ids);
    const all = db.prepare('SELECT id FROM categories').all().map((c) => c.id);
    if (ids.length !== all.length || !all.every((id) => ids.includes(id))) throw fail(400, 'Lista categoriilor s-a schimbat între timp. Reîncărcați pagina.');
    tx(() => {
      const up = db.prepare('UPDATE categories SET sort = ? WHERE id = ?');
      ids.forEach((id, i) => up.run(i, id));
    });
    audit(req, 'categorii reordonate');
    return { ok: true };
  });
  app.delete('/api/categories/:id', { preHandler: requireAdmin }, async (req) => {
    const id = paramId(req);
    const old = db.prepare('SELECT name FROM categories WHERE id = ?').get(id);
    if (!old) throw fail(404, 'Categoria nu a fost găsită.');
    db.prepare('DELETE FROM categories WHERE id = ?').run(id);
    audit(req, 'categorie ștearsă', old.name);
    return { ok: true };
  });
  app.post('/api/tags', { preHandler: requireAdmin }, async (req) => {
    const name = str(req.body?.name, 80);
    const category_id = idOrNull(req.body?.category_id);
    if (!name) throw fail(400, 'Introduceți denumirea etichetei.');
    if (!db.prepare('SELECT 1 FROM categories WHERE id = ?').get(category_id)) throw fail(400, 'Categoria nu există.');
    const id = lastId(db.prepare('INSERT INTO tags (category_id, name) VALUES (?, ?)').run(category_id, name));
    audit(req, 'etichetă adăugată', name);
    return { id };
  });
  app.put('/api/tags/:id', { preHandler: requireAdmin }, async (req) => {
    const name = str(req.body?.name, 80);
    if (!name) throw fail(400, 'Introduceți denumirea etichetei.');
    const r = db.prepare('UPDATE tags SET name = ? WHERE id = ?').run(name, paramId(req));
    if (!r.changes) throw fail(404, 'Eticheta nu a fost găsită.');
    audit(req, 'etichetă modificată', name);
    return { ok: true };
  });
  app.delete('/api/tags/:id', { preHandler: requireAdmin }, async (req) => {
    const id = paramId(req);
    const old = db.prepare('SELECT name FROM tags WHERE id = ?').get(id);
    if (!old) throw fail(404, 'Eticheta nu a fost găsită.');
    db.prepare('DELETE FROM tags WHERE id = ?').run(id);
    audit(req, 'etichetă ștearsă', old.name);
    return { ok: true };
  });

  // --- documente ---
  app.get('/api/documents', { preHandler: requireUser }, async (req) => listDocuments(req.user));

  app.post('/api/documents', { preHandler: requireEditor }, async (req) => {
    const { doc, saved } = await readDocForm(req);
    return createDocument(req, doc, saved);
  });

  app.put('/api/documents/:id', { preHandler: requireEditor }, async (req) => {
    const id = paramId(req);
    const old = db.prepare('SELECT id, created_by FROM documents WHERE id = ?').get(id);
    if (!old || !canEdit(req.user, old)) {
      await discardUploads(req);
      throw fail(404, 'Documentul nu a fost găsit sau nu îl puteți modifica.');
    }
    const { doc, saved } = await readDocForm(req, id);
    return updateDocument(req, id, doc, saved);
  });

  // --- notificări: documente nevăzute și semnături ---
  app.post('/api/documents/seen-all', { preHandler: requireUser }, async (req) => {
    const acc = accessClause(req.user);
    db.prepare(`INSERT OR IGNORE INTO document_seen (user_id, document_id) SELECT ?, d.id FROM documents d WHERE ${acc.sql}`).run(req.user.id, ...acc.params);
    return { ok: true };
  });
  app.post('/api/documents/:id/seen', { preHandler: requireUser }, async (req) => {
    const doc = accessibleDoc(req.user, paramId(req));
    if (!doc) throw fail(404, 'Documentul nu a fost găsit.');
    markSeen(req.user.id, doc.id);
    return { ok: true };
  });
  // documente cu stea: o preferință personală, fără efect asupra celorlalți
  app.post('/api/documents/:id/favorite', { preHandler: requireUser }, async (req) => {
    const doc = accessibleDoc(req.user, paramId(req));
    if (!doc) throw fail(404, 'Documentul nu a fost găsit.');
    if (req.body && req.body.on === false) db.prepare('DELETE FROM document_favorites WHERE user_id = ? AND document_id = ?').run(req.user.id, doc.id);
    else db.prepare('INSERT OR IGNORE INTO document_favorites (user_id, document_id) VALUES (?, ?)').run(req.user.id, doc.id);
    return { ok: true };
  });
  app.post('/api/documents/seen-many', { preHandler: requireUser }, async (req) => {
    let n = 0;
    for (const id of idList((req.body || {}).ids)) {
      if (accessibleDoc(req.user, id)) {
        markSeen(req.user.id, id);
        n++;
      }
    }
    return { ok: true, count: n };
  });
  // Mai multe documente într-o singură arhivă ZIP: câte un dosar pentru fiecare document.
  app.get('/api/documents/zip', { preHandler: requireUser }, async (req, reply) => {
    const ids = idList(String(req.query.ids || '').split(',')).slice(0, 500);
    if (!ids.length) throw fail(400, 'Alegeți cel puțin un document.');
    const acc = accessClause(req.user);
    const docs = db
      .prepare(`SELECT d.id, d.title, d.number, d.doc_date FROM documents d WHERE d.id IN (${ids.map(() => '?').join(',')}) AND ${acc.sql} ORDER BY d.doc_date DESC, d.id DESC`)
      .all(...ids, ...acc.params);
    if (!docs.length) throw fail(404, 'Documentele nu au fost găsite.');
    const entries = [];
    const used = new Set();
    const unique = (name) => {
      let n = name;
      for (let i = 2; used.has(n.toLowerCase()); i++) n = name.replace(/(\.[^./]*)?$/, ` (${i})$1`);
      used.add(n.toLowerCase());
      return n;
    };
    let total = 0;
    for (const d of docs) {
      const folder = unique(zip.safeName(`${d.doc_date || 'fara data'} ${d.number ? d.number + ' ' : ''}${d.title}`, 100));
      for (const f of db.prepare('SELECT name, stored FROM document_files WHERE document_id = ? ORDER BY id').all(d.id)) {
        const file = path.join(UPLOAD_DIR, f.stored);
        let size;
        try {
          size = fs.statSync(file).size;
        } catch {
          continue; // fișier lipsă de pe disc: se semnalează la pornire, nu blochează arhiva
        }
        total += size;
        entries.push({ name: unique(folder + '/' + zip.safeName(f.name, 150)), file, size });
      }
    }
    if (!entries.length) throw fail(404, 'Documentele alese nu au fișiere.');
    if (entries.length > zip.MAX_ENTRIES || total > zip.MAX_TOTAL) throw fail(400, 'Arhiva ar fi prea mare. Alegeți mai puține documente.');
    for (const d of docs) markSeen(req.user.id, d.id);
    audit(req, 'arhivă descărcată', `${docs.length} documente: ${docs.map((d) => '#' + d.id).join(', ')}`);
    reply.type('application/zip').header('Content-Disposition', `attachment; filename="documente-${localToday()}.zip"`);
    return reply.send(Readable.from(zip.zipStream(entries)));
  });

  // --- semnare cu tokenul prin puntea FleetView ---
  // Emite un jeton de scurtă durată, legat de utilizatorul autentificat. Browserul îl
  // trimite tăvii FleetView (ca Bearer), care îl validează prin /api/sign/validate.
  app.post('/api/sign/token', { preHandler: requireUser }, async (req) => {
    // Cel mult câteva jetoane active per utilizator (mai multe file deschise), ca
    // cererile repetate să nu umple memoria; se renunță la cele mai vechi.
    const mine = [...signTokens].filter(([, t]) => t.userId === req.user.id);
    for (const [k] of mine.slice(0, Math.max(0, mine.length - (MAX_SIGN_TOKENS_PER_USER - 1)))) signTokens.delete(k);
    const token = crypto.randomBytes(32).toString('hex');
    signTokens.set(sha(token), { userId: req.user.id, exp: Date.now() + SIGN_TOKEN_MS });
    audit(req, 'jeton de semnare emis');
    return { token, bridge: SIGN_BRIDGE_ORIGIN };
  });
  // Apelat server-la-server de puntea FleetView ca să confirme un jeton de semnare.
  // Jetonul însuși (din corp) este autentificarea; nu se cere cookie de sesiune.
  app.post('/api/sign/validate', { preHandler: requireSignToken }, async (req) => ({
    ok: true,
    user: { username: req.signUser.username, name: req.signUser.full_name },
  }));

  // --- semnarea unui PDF ---
  // Fișierul original (nu o versiune semnată) și documentul lui.
  const originalFile = db.prepare(
    `SELECT f.id, f.name, f.stored, f.document_id, f.refused_at, d.title, d.number, d.doc_date, d.created_by
     FROM document_files f JOIN documents d ON d.id = f.document_id WHERE f.id = ? AND f.source_id IS NULL AND f.signed_by_name IS NULL`
  );
  const behalfOf = (turn, user) =>
    turn === user.id ? '' : ` în locul: ${(db.prepare('SELECT full_name FROM users WHERE id = ?').get(turn) || {}).full_name || '#' + turn}`;

  // Semnatarul aflat la rând (sau înlocuitorul lui) încarcă PDF-ul semnat digital; acesta devine versiunea pe care
  // o semnează următorul din lanțul fișierului. Celelalte fișiere ale documentului nu sunt atinse.
  app.post('/api/files/:id/sign', { preHandler: requireUser }, async (req) => {
    const fileId = paramId(req);
    const f = originalFile.get(fileId);
    // verificăm înainte de a scrie ceva pe disc: doar persoana aflată la rând (sau înlocuitorul ei) poate încărca
    const turn = f && currentSigner(fileId);
    if (!turn || actorOf(turn) !== req.user.id) {
      await discardUploads(req);
      throw fail(403, 'Nu este rândul dvs. să semnați acest fișier.');
    }
    const { data, saved } = await readUploads(req);
    const viaMoldSign = data?.method === 'moldsign';
    try {
      if (saved.length !== 1) throw fail(400, saved.length ? 'Încărcați un singur fișier: versiunea semnată a acestui PDF.' : 'Încărcați fișierul semnat.');
      const up = saved[0];
      const file = path.join(UPLOAD_DIR, up.stored);
      // Un PDF trebuie să conțină cel puțin o semnătură, iar niciuna nu poate fi deteriorată sau aplicată pe alt
      // conținut. Încrederea în certificat nu blochează încărcarea; se vede la verificare. (Fișierele vechi,
      // ne-PDF, cu lanț dinainte de versiunea 2.0, se pot doar încărca, fără verificare.)
      if (isPdf(f.name)) {
        if (!isPdf(up.name) || !contentMatches(file, 'application/pdf')) throw fail(400, 'Versiunea semnată trebuie să fie tot un fișier PDF.');
        const buf = await fs.promises.readFile(file);
        const sigs = pdfsig.verifyPdf(buf, DATA_DIR);
        if (!sigs.length) throw fail(400, `„${up.name}” nu conține nicio semnătură electronică.`);
        const bad = sigs.find((x) => x.status === 'invalid');
        if (bad) throw fail(400, `„${up.name}” conține o semnătură nevalidă: ${bad.problems[0]}`);
        // Versiunea nouă trebuie să pornească de la cea curentă: toate semnăturile de până acum rămân neatinse și se
        // adaugă cel puțin una. Altfel semnatarul aflat la rând ar putea înlocui conținutul cu alt PDF (semnat de el
        // însuși) sau ar putea retrimite versiunea anterioară, ușor modificată, fără să o semneze.
        const current = db.prepare('SELECT stored FROM document_files WHERE source_id = ? ORDER BY id DESC LIMIT 1').get(fileId)?.stored || f.stored;
        const before = pdfsig.signatureIds(await fs.promises.readFile(path.join(UPLOAD_DIR, current)).catch(() => Buffer.alloc(0)));
        const after = new Set(pdfsig.signatureIds(buf));
        if (before.some((x) => !after.has(x))) {
          throw fail(400, `„${up.name}” nu păstrează semnăturile anterioare ale fișierului. Semnați versiunea curentă, descărcată din aplicație.`);
        }
        if (after.size <= before.length) throw fail(400, `„${up.name}” nu conține o semnătură nouă față de versiunea curentă.`);
      }
      // un fișier identic cu originalul sau cu versiunea semnată = descărcat și încărcat înapoi fără a fi semnat
      const hash = await fileHash(up.stored);
      for (const x of db.prepare('SELECT stored FROM document_files WHERE id = ? OR source_id = ?').all(fileId, fileId)) {
        if ((await fileHash(x.stored).catch(() => '')) === hash) throw fail(400, `„${up.name}” este identic cu versiunea existentă. Încărcați versiunea semnată de dvs.`);
      }
      let replaced = [];
      tx(() => {
        // lanțul poate fi modificat de autor cât timp fișierul se încarcă: verificăm din nou, atomic
        if (currentSigner(fileId) !== turn || actorOf(turn) !== req.user.id) throw fail(403, 'Ordinea semnării s-a schimbat între timp; nu mai este rândul dvs.');
        // se păstrează doar ultima versiune semnată: ea conține deja semnăturile anterioare
        replaced = db.prepare('SELECT stored FROM document_files WHERE source_id = ?').all(fileId).map((x) => x.stored);
        db.prepare('DELETE FROM document_files WHERE source_id = ?').run(fileId);
        db.prepare(
          "INSERT INTO document_files (document_id, name, stored, size, signed_by, signed_by_name, source_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))"
        ).run(f.document_id, up.name, up.stored, up.size, req.user.id, req.user.full_name, fileId);
        const r = db
          .prepare("UPDATE document_signers SET signed_at = datetime('now'), signed_by_name = ? WHERE file_id = ? AND user_id = ? AND signed_at IS NULL")
          .run(turn === req.user.id ? null : req.user.full_name, fileId, turn);
        if (!r.changes) throw fail(403, 'Nu este rândul dvs. să semnați acest fișier.');
        db.prepare("UPDATE documents SET updated_at = datetime('now') WHERE id = ?").run(f.document_id);
        markSeen(req.user.id, f.document_id);
      });
      removeStored(replaced);
      audit(req, 'document semnat', `#${f.document_id} ${f.title}: ${f.name}${viaMoldSign ? ' (MoldSign)' : ''}${behalfOf(turn, req.user)}`);
    } catch (e) {
      removeStored(saved.map((x) => x.stored));
      throw e;
    }
    return { ok: true, mail: await notifySigners(req, f.document_id, [turnOf(fileId)]) };
  });
  // Semnatarul aflat la rând (sau înlocuitorul lui) refuză semnarea unui PDF, cu o explicație. Semnăturile acelui
  // fișier se anulează (versiunea lui semnată se elimină), lanțul lui stă până când autorul îl repune în circulație,
  // iar autorul este anunțat. Celelalte fișiere ale documentului își continuă semnarea.
  app.post('/api/files/:id/refuse', { preHandler: requireUser }, async (req) => {
    const fileId = paramId(req);
    const f = originalFile.get(fileId);
    const turn = f && currentSigner(fileId);
    if (!turn || actorOf(turn) !== req.user.id) throw fail(403, 'Nu este rândul dvs. să semnați acest fișier.');
    const reason = text((req.body || {}).reason, 2000);
    if (reason.length < 5) throw fail(400, 'Explicați motivul refuzului (cel puțin câteva cuvinte).');
    if ((req.body || {}).confirm !== true) throw fail(400, 'Confirmați refuzul.');
    let removed = [];
    let canceled = [];
    tx(() => {
      if (currentSigner(fileId) !== turn || actorOf(turn) !== req.user.id) throw fail(403, 'Ordinea semnării s-a schimbat între timp; nu mai este rândul dvs.');
      canceled = db
        .prepare('SELECT u.full_name FROM document_signers s JOIN users u ON u.id = s.user_id WHERE s.file_id = ? AND s.signed_at IS NOT NULL ORDER BY s.position')
        .all(fileId)
        .map((r) => r.full_name);
      removed = db.prepare('SELECT stored FROM document_files WHERE source_id = ?').all(fileId).map((x) => x.stored);
      db.prepare('DELETE FROM document_files WHERE source_id = ?').run(fileId);
      db.prepare('UPDATE document_signers SET signed_at = NULL, signed_by_name = NULL WHERE file_id = ?').run(fileId);
      db.prepare("UPDATE document_files SET refused_at = datetime('now'), refused_by = ?, refused_by_name = ?, refuse_reason = ? WHERE id = ?").run(
        req.user.id, req.user.full_name, reason, fileId
      );
      db.prepare("UPDATE documents SET updated_at = datetime('now') WHERE id = ?").run(f.document_id);
      markSeen(req.user.id, f.document_id);
    });
    removeStored(removed);
    audit(
      req,
      'semnare refuzată',
      `#${f.document_id} ${f.title}: ${f.name}${behalfOf(turn, req.user)}; semnături anulate: ${canceled.length ? canceled.join(', ') : 'niciuna'}; motiv: ${reason}`
    );
    const author = f.created_by && db.prepare('SELECT full_name, email FROM users WHERE id = ? AND active = 1').get(f.created_by);
    const m = author && author.full_name ? await mail.sendRefusal(f, author, { name: req.user.full_name, reason, canceled, file: f.name }, seenOrigin) : null;
    return { ok: true, canceled: canceled.length, mail: m };
  });
  // Autorul (sau un administrator) repune în circulație un PDF refuzat: opțional cu o versiune nouă, care înlocuiește
  // originalul. Semnarea fișierului reîncepe de la primul semnatar din lanțul lui.
  app.post('/api/files/:id/resume', { preHandler: requireEditor }, async (req) => {
    const fileId = paramId(req);
    const f = originalFile.get(fileId);
    const multipart = req.isMultipart();
    if (!f || !canEdit(req.user, f) || !f.refused_at) {
      if (multipart) await discardUploads(req);
      throw fail(404, 'Fișierul nu a fost găsit, nu îl puteți modifica sau semnarea lui nu a fost refuzată.');
    }
    const saved = multipart ? (await readUploads(req)).saved : [];
    const up = saved[0];
    const removed = [];
    try {
      if (multipart && saved.length !== 1) throw fail(400, 'Alegeți un singur fișier: noua versiune a PDF-ului.');
      if (up && (!isPdf(up.name) || !contentMatches(path.join(UPLOAD_DIR, up.stored), 'application/pdf'))) throw fail(400, 'Noua versiune trebuie să fie un fișier PDF.');
      tx(() => {
        if (!db.prepare('SELECT 1 FROM document_files WHERE id = ? AND refused_at IS NOT NULL').get(fileId)) throw fail(409, 'Fișierul a fost deja repus în circulație.');
        if (up) {
          // versiunea nouă înlocuiește originalul (versiunea semnată a fost eliminată la refuz)
          removed.push(f.stored, ...versionsStored(fileId));
          db.prepare('DELETE FROM file_versions WHERE file_id = ?').run(fileId);
          db.prepare("UPDATE document_files SET name = ?, stored = ?, size = ?, created_at = datetime('now'), version = 1, edited_by_name = NULL, edited_at = NULL WHERE id = ?").run(
            up.name, up.stored, up.size, fileId
          );
          // o versiune nouă apare din nou ca „nevăzută” pentru ceilalți
          db.prepare('DELETE FROM document_seen WHERE document_id = ? AND user_id <> ?').run(f.document_id, req.user.id);
        }
        db.prepare("UPDATE document_files SET refused_at = NULL, refused_by = NULL, refused_by_name = NULL, refuse_reason = '' WHERE id = ?").run(fileId);
        db.prepare("UPDATE documents SET updated_at = datetime('now'), sign_reminded = '' WHERE id = ?").run(f.document_id);
      });
    } catch (e) {
      removeStored(saved.map((x) => x.stored));
      throw e;
    }
    removeStored(removed);
    audit(req, 'fișier repus în circulație', `#${f.document_id} ${f.title}: ${f.name}${up ? ' → versiune nouă ' + up.name : ' (fără modificări)'}`);
    return { ok: true, mail: await notifySigners(req, f.document_id, [turnOf(fileId)]) };
  });
  app.post('/api/documents/:id/remind', { preHandler: requireEditor }, async (req) => {
    const id = paramId(req);
    const old = db.prepare('SELECT id, created_by FROM documents WHERE id = ?').get(id);
    if (!old || !canEdit(req.user, old)) throw fail(404, 'Documentul nu a fost găsit.');
    const turns = docTurns(id);
    if (!turns.length) throw fail(400, 'Nu așteaptă nimeni să semneze: fișierele sunt semnate sau au semnarea refuzată.');
    // cel mult o retrimitere la 5 minute pentru același document, ca semnatarii să nu fie inundați de e-mailuri
    const last = reminded.get(id) || 0;
    if (Date.now() - last < 5 * 60000) throw fail(429, 'Notificarea a fost retrimisă recent. Reîncercați peste câteva minute.');
    reminded.set(id, Date.now());
    return { mail: await notifySigners(req, id, turns) };
  });

  // --- spre informare: versiuni proprii și comentarii la fișierele Word / Excel ---
  // Oricine vede documentul poate încărca propria versiune a unui fișier Word / Excel și / sau un comentariu
  // scurt, cât timp informarea este deschisă. Toate contribuțiile sunt vizibile celor care văd documentul.
  app.post('/api/files/:id/contributions', { preHandler: requireUser }, async (req) => {
    const fileId = paramId(req);
    const acc = accessClause(req.user);
    const f = db
      .prepare(
        `SELECT f.id, f.name, f.document_id, d.title, d.informare, d.review_until FROM document_files f JOIN documents d ON d.id = f.document_id
         WHERE f.id = ? AND f.source_id IS NULL AND f.signed_by_name IS NULL AND ${acc.sql}`
      )
      .get(fileId, ...acc.params);
    const multipart = req.isMultipart();
    const refuse = async (code, message) => {
      if (multipart) await discardUploads(req);
      throw fail(code, message);
    };
    if (!f) await refuse(404, 'Fișierul nu a fost găsit.');
    if (!informOpen(f)) await refuse(400, f.informare ? 'Termenul pentru informare a expirat.' : 'Documentul nu este trimis spre informare.');
    const kind = informKind(f.name);
    if (!kind) await refuse(400, 'La informare se pot adăuga versiuni și comentarii doar pentru fișierele Word sau Excel.');
    const { data, saved } = multipart ? await readUploads(req) : { data: req.body, saved: [] };
    try {
      if (saved.length > 1) throw fail(400, 'Încărcați o singură versiune.');
      const comment = text(data && data.comment, 2000);
      if (comment.length > MAX_COMMENT) throw fail(400, `Comentariul poate avea cel mult ${MAX_COMMENT} de caractere.`);
      const up = saved[0];
      if (up && informKind(up.name) !== kind) {
        throw fail(400, kind === 'word' ? 'Versiunea trebuie să fie tot un document Word (.docx, .doc, .odt, .rtf).' : 'Versiunea trebuie să fie tot un tabel Excel (.xlsx, .xls, .ods, .csv).');
      }
      if (!up && !comment) throw fail(400, 'Încărcați versiunea dvs. sau scrieți un comentariu.');
      // oricine vede documentul poate contribui: o limită pe persoană și fișier împiedică umplerea discului
      if (db.prepare('SELECT COUNT(*) AS n FROM file_contributions WHERE file_id = ? AND user_id = ?').get(fileId, req.user.id).n >= MAX_CONTRIBUTIONS) {
        throw fail(400, `Cel mult ${MAX_CONTRIBUTIONS} contribuții de persoană la un fișier. Ștergeți una dintre cele anterioare.`);
      }
      const id = lastId(
        db
          .prepare('INSERT INTO file_contributions (document_id, file_id, user_id, user_name, name, stored, size, comment) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(f.document_id, fileId, req.user.id, req.user.full_name, up ? up.name : null, up ? up.stored : null, up ? up.size : null, comment)
      );
      markSeen(req.user.id, f.document_id);
      audit(req, 'informare: contribuție adăugată', `#${f.document_id} ${f.title}: ${f.name}${up ? '; versiune ' + up.name : ''}${comment ? '; comentariu: ' + comment : ''}`);
      return { id };
    } catch (e) {
      removeStored(saved.map((x) => x.stored));
      throw e;
    }
  });
  // Contribuția proprie se poate șterge cât timp informarea este deschisă; autorul documentului (sau un
  // administrator) poate șterge orice contribuție, oricând.
  app.delete('/api/contributions/:id', { preHandler: requireUser }, async (req) => {
    const c = db
      .prepare(
        `SELECT c.id, c.user_id, c.user_name, c.name, c.stored, c.comment, c.document_id, f.name AS file, d.title, d.created_by, d.informare, d.review_until
         FROM file_contributions c JOIN document_files f ON f.id = c.file_id JOIN documents d ON d.id = c.document_id WHERE c.id = ?`
      )
      .get(paramId(req));
    const allowed = c && accessibleDoc(req.user, c.document_id) && (canEdit(req.user, c) || (c.user_id === req.user.id && informOpen(c)));
    if (!allowed) throw fail(404, 'Contribuția nu a fost găsită sau nu o puteți șterge.');
    db.prepare('DELETE FROM file_contributions WHERE id = ?').run(c.id);
    if (c.stored) removeStored([c.stored]);
    audit(req, 'informare: contribuție ștearsă', `#${c.document_id} ${c.title}: ${c.file}; de la ${c.user_name}${c.name ? '; versiune ' + c.name : ''}`);
    return { ok: true };
  });
  app.get('/api/contributions/:id', { preHandler: requireUser }, async (req, reply) => {
    const c = db.prepare('SELECT name, stored, document_id, user_name FROM file_contributions WHERE id = ? AND stored IS NOT NULL').get(paramId(req));
    const file = c && accessibleDoc(req.user, c.document_id) ? path.join(UPLOAD_DIR, c.stored) : null;
    if (!file || !fs.existsSync(file)) throw fail(404, 'Versiunea nu a fost găsită.');
    const ext = path.extname(c.name);
    if (sendStored(req, reply, file, `${path.basename(c.name, ext)} (${c.user_name})${ext}`)) {
      markSeen(req.user.id, c.document_id);
      audit(req, 'informare: versiune descărcată', `#${c.document_id} ${c.name} (de la ${c.user_name})`);
    }
    return reply;
  });

  // --- setări (admin): păstrate în baza de date, deci rămân la actualizarea aplicației ---
  const publicSettings = () => {
    const { smtp_pass, ...s } = mail.getSettings();
    return { ...s, has_password: !!smtp_pass, mcp_enabled: mcpEnabled() };
  };
  app.get('/api/admin/settings', { preHandler: requireAdmin }, async () => publicSettings());
  app.put('/api/admin/settings', { preHandler: requireAdmin }, async (req) => {
    const b = req.body || {};
    const port = str(b.smtp_port, 5);
    if (port && !(Number(port) >= 1 && Number(port) <= 65535)) throw fail(400, 'Portul SMTP trebuie să fie între 1 și 65535.');
    const app_url = str(b.app_url, 200);
    if (app_url && !/^https?:\/\/[^\s]+$/.test(app_url)) throw fail(400, 'Adresa aplicației trebuie să înceapă cu http:// sau https://.');
    const values = {
      smtp_host: str(b.smtp_host, 200),
      smtp_port: port,
      smtp_secure: b.smtp_secure === 'tls' ? 'tls' : '',
      smtp_user: str(b.smtp_user, 200),
      smtp_from: str(b.smtp_from, 200),
      app_url,
    };
    // parola nu este trimisă niciodată înapoi către browser; se schimbă doar dacă este completată
    if (b.clear_password) values.smtp_pass = '';
    else if (b.smtp_pass) values.smtp_pass = String(b.smtp_pass).slice(0, 500);
    const mcpBefore = mcpEnabled();
    tx(() => {
      mail.saveSettings(values);
      if (typeof b.mcp_enabled === 'boolean') {
        db.prepare("INSERT INTO settings (key, value) VALUES ('mcp_enabled', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(b.mcp_enabled ? '1' : '0');
      }
    });
    audit(
      req,
      'setări modificate',
      `SMTP ${values.smtp_host || 'dezactivat'}; asistenți AI ${mcpEnabled() ? 'permiși' : 'opriți'}${mcpEnabled() !== mcpBefore ? ' (schimbat)' : ''}`
    );
    return publicSettings();
  });
  app.post('/api/admin/settings/test', { preHandler: requireAdmin }, async (req) => {
    const to = str(req.body?.to, 200);
    if (!EMAIL_RE.test(to)) throw fail(400, 'Introduceți o adresă de e-mail validă pentru test.');
    if (!mail.enabled()) throw fail(400, 'Completați și salvați mai întâi serverul SMTP.');
    try {
      await mail.sendTest(to);
    } catch (e) {
      throw fail(400, 'E-mailul nu a putut fi trimis: ' + e.message);
    }
    return { ok: true };
  });

  app.get('/api/admin/audit', { preHandler: requireAdmin }, async () => ({
    rows: db.prepare('SELECT id, at, username, ip, action, details FROM audit_log ORDER BY id DESC LIMIT 2000').all(),
    total: db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n,
    oldest: db.prepare('SELECT MIN(at) AS at FROM audit_log').get().at,
    retentionDays: AUDIT_RETENTION_DAYS,
    integrity: verifyAudit(),
  }));
  // Șterge înregistrările până la data indicată, inclusiv. Ziua de azi rămâne întotdeauna în jurnal,
  // iar ștergerea însăși este înregistrată, ca să nu poată trece neobservată.
  app.post('/api/admin/audit/prune', { preHandler: requireAdmin }, async (req) => {
    const until = str(req.body?.until, 10);
    if (!validDate(until)) throw fail(400, 'Alegeți o dată validă.');
    if (until >= localToday()) throw fail(400, 'Se pot șterge doar înregistrările din zilele anterioare celei de azi.');
    // ora din jurnal este UTC: ziua de azi după UTC rămâne și ea (o protejează și baza de date, vezi db.js)
    const r = db.prepare("DELETE FROM audit_log WHERE at < min(date(?, '+1 day'), date('now'))").run(until);
    audit(req, 'jurnal curățat', `${r.changes} înregistrări până la ${until.split('-').reverse().join('.')} inclusiv`);
    return { deleted: Number(r.changes) };
  });

  // --- copie de rezervă completă (admin) ---
  app.get('/api/admin/export', { preHandler: requireAdmin }, async (req, reply) => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
    audit(req, 'export complet');
    reply.type('application/octet-stream').header('Content-Disposition', `attachment; filename="ansc-backup-${stamp}.anscbackup"`);
    return reply.send(backup.createExportStream());
  });
  // Corpul cererii este chiar arhiva, citită ca flux (poate avea mulți GB).
  let importing = false;
  app.addContentTypeParser('application/octet-stream', (req, payload, done) => done(null, payload));
  app.post('/api/admin/import', { preHandler: requireAdmin, bodyLimit: 1024 ** 4 }, async (req) => {
    if (!req.body || typeof req.body.pipe !== 'function') throw fail(400, 'Încărcați fișierul de backup.');
    if (importing) {
      req.body.resume();
      throw fail(409, 'Un import este deja în curs.');
    }
    importing = true;
    try {
      const r = await backup.importArchive(req.body);
      audit(req, 'import complet', `${r.documents} documente, ${r.users} utilizatori, backup din ${r.created_at}`);
      return r;
    } catch (e) {
      req.log.warn(e);
      audit(req, 'import eșuat', e.message);
      throw fail(400, e.expose ? e.message : 'Arhiva este deteriorată sau nu este un backup e-Management ANSC. Nimic nu a fost modificat.');
    } finally {
      importing = false;
    }
  });

  app.delete('/api/documents/:id', { preHandler: requireEditor }, async (req) => {
    const id = paramId(req);
    const old = db.prepare('SELECT id, title, created_by FROM documents WHERE id = ?').get(id);
    if (!old || !canEdit(req.user, old)) throw fail(404, 'Documentul nu a fost găsit sau nu îl puteți șterge.');
    const signers = db.prepare('SELECT signed_at FROM document_signers WHERE document_id = ?').all(id);
    if (!canDelete(req.user, old, signers)) throw fail(403, 'Documentul are deja semnături; doar un administrator îl poate șterge.');
    audit(req, 'document șters', `#${id} ${old.title}`);
    const stored = originalsOf(id).flatMap((f) => storedOf(f.id));
    db.prepare('DELETE FROM documents WHERE id = ?').run(id);
    removeStored(stored);
    return { ok: true };
  });

  // Fișierul (original sau versiune semnată), dacă documentul lui este vizibil utilizatorului.
  function accessibleFile(user, id) {
    const acc = accessClause(user);
    return db
      .prepare(`SELECT f.id, f.name, f.stored, f.document_id FROM document_files f JOIN documents d ON d.id = f.document_id WHERE f.id = ? AND ${acc.sql}`)
      .get(id, ...acc.params);
  }

  // Versiunile anterioare ale unui fișier modificat în editorul din pagină (eliminat în 2.0), păstrate pentru istoric.
  app.get('/api/files/:id/versions', { preHandler: requireUser }, async (req) => {
    const f = accessibleFile(req.user, paramId(req));
    if (!f) throw fail(404, 'Fișierul nu a fost găsit.');
    return db.prepare('SELECT id, version, size, edited_by_name, created_at FROM file_versions WHERE file_id = ? ORDER BY version DESC').all(f.id);
  });
  app.get('/api/file-versions/:id', { preHandler: requireUser }, async (req, reply) => {
    const v = db.prepare('SELECT file_id, version, stored FROM file_versions WHERE id = ?').get(paramId(req));
    const f = v && accessibleFile(req.user, v.file_id);
    const file = f && path.join(UPLOAD_DIR, v.stored);
    if (!f || !fs.existsSync(file)) throw fail(404, 'Versiunea nu a fost găsită.');
    const ext = path.extname(f.name);
    const name = `${path.basename(f.name, ext)} (versiunea ${v.version})${ext}`;
    if (sendStored(req, reply, file, name)) audit(req, 'versiune veche descărcată', `#${f.document_id} ${f.name} (versiunea ${v.version})`);
    return reply;
  });

  app.get('/api/files/:id', { preHandler: requireUser }, async (req, reply) => {
    const acc = accessClause(req.user);
    const f = db
      .prepare(`SELECT f.name, f.stored, f.document_id FROM document_files f JOIN documents d ON d.id = f.document_id WHERE f.id = ? AND ${acc.sql}`)
      .get(paramId(req), ...acc.params);
    const file = f && path.join(UPLOAD_DIR, f.stored);
    if (!f || !fs.existsSync(file)) throw fail(404, 'Fișierul nu a fost găsit.');
    // doar PDF și imaginile (verificate după conținut) se deschid în browser; restul se descarcă
    if (sendStored(req, reply, file, f.name, { inline: true })) {
      markSeen(req.user.id, f.document_id); // deschiderea unui fișier înseamnă că documentul a fost văzut
      audit(req, 'fișier descărcat', `#${f.document_id} ${f.name}`);
    }
    return reply;
  });
  // Verificarea semnăturilor dintr-un PDF, pe server și fără rețea (vezi src/pdfsig.js).
  app.get('/api/files/:id/signatures', { preHandler: requireUser }, async (req) => {
    const acc = accessClause(req.user);
    const f = db
      .prepare(`SELECT f.name, f.stored FROM document_files f JOIN documents d ON d.id = f.document_id WHERE f.id = ? AND ${acc.sql}`)
      .get(paramId(req), ...acc.params);
    const file = f && path.join(UPLOAD_DIR, f.stored);
    if (!f || !fs.existsSync(file)) throw fail(404, 'Fișierul nu a fost găsit.');
    if (!isPdf(f.name)) throw fail(400, 'Verificarea semnăturii este disponibilă doar pentru fișiere PDF.');
    return { name: f.name, signatures: pdfsig.verifyPdf(await fs.promises.readFile(file), DATA_DIR) };
  });
});

// ---------- asistenți AI (MCP) ----------
// POST /api/mcp, autentificat cu jetonul personal; aceleași reguli de acces și același jurnal ca în pagină.
app.register(async (app) =>
  require('./mcp')(app, {
    db, fail, str, isId, sha, audit, UPLOAD_DIR, DATA_DIR, MAX_FILE, pdfsig, reminded,
    isBlocked, recordFail, mcpEnabled, localToday, accessClause, listDocuments, readDoc, createDocument, updateDocument,
    currentSigner, docTurns, actorOf, notifySigners, markSeen, removeStored, BLOCKED_EXT, fileName,
  })
);

// ---------- întreținere la pornire ----------
// Un import întrerupt (oprirea serverului, pana de curent) lasă în urmă un folder temporar, uneori mare.
function cleanupLeftovers() {
  try {
    for (const n of fs.readdirSync(DATA_DIR)) {
      if (/^import-/.test(n)) fs.rmSync(path.join(DATA_DIR, n), { recursive: true, force: true });
    }
    // Fișierele fără document (o încărcare întreruptă) nu se șterg automat, doar se semnalează.
    const known = new Set(
      db
        .prepare('SELECT stored FROM document_files UNION ALL SELECT stored FROM file_versions UNION ALL SELECT stored FROM file_contributions WHERE stored IS NOT NULL')
        .all()
        .map((r) => r.stored)
    );
    const orphans = fs.readdirSync(UPLOAD_DIR).filter((n) => !known.has(n)).length;
    if (orphans) console.warn(`Atenție: ${orphans} fișiere din ${UPLOAD_DIR} nu aparțin niciunui document.`);
    const missing = [...known].filter((n) => !fs.existsSync(path.join(UPLOAD_DIR, n))).length;
    if (missing) console.warn(`Atenție: ${missing} fișiere ale documentelor lipsesc din ${UPLOAD_DIR}.`);
  } catch (e) {
    console.error('Verificarea folderului de date a eșuat:', e.message);
  }
}
cleanupLeftovers();

// Jurnalul păstrează ultimele 90 de zile; ce este mai vechi se șterge la pornire și apoi o dată pe zi.
function pruneOldAudit() {
  try {
    const r = db.prepare("DELETE FROM audit_log WHERE at < datetime('now', ?)").run(`-${AUDIT_RETENTION_DAYS} days`);
    if (r.changes) auditInsert.run('sistem', '', 'jurnal curățat automat', `${r.changes} înregistrări mai vechi de ${AUDIT_RETENTION_DAYS} de zile`);
  } catch (e) {
    console.error('Curățarea jurnalului a eșuat:', e.message);
  }
}
pruneOldAudit();
setInterval(pruneOldAudit, 24 * 3600 * 1000).unref();

// Termenul de semnare: cu o zi înainte și apoi în fiecare zi cât timp este depășit, persoana aflată la rând
// (sau înlocuitorul ei) primește o reamintire prin e-mail, cel mult una pe zi, în timpul programului.
function remindDeadlines() {
  try {
    const now = new Date();
    const hour = now.getHours();
    // doar în zilele lucrătoare, în timpul programului
    if (hour < 9 || hour >= 18 || now.getDay() === 0 || now.getDay() === 6) return;
    const today = localToday();
    const due = db
      .prepare(
        `SELECT d.id, d.title FROM documents d WHERE d.sign_until <> '' AND d.sign_until <= ? AND d.sign_reminded <> ?
           AND EXISTS (SELECT 1 FROM document_signers s WHERE s.document_id = d.id AND s.signed_at IS NULL)`
      )
      .all(localDay(1), today);
    for (const d of due) {
      db.prepare('UPDATE documents SET sign_reminded = ? WHERE id = ?').run(today, d.id);
      const turns = docTurns(d.id);
      if (!turns.length) continue;
      notifySigners(null, d.id, turns, { reminder: true })
        .then((r) => {
          if (r && r.sent.length) auditInsert.run('sistem', '', 'reamintire de semnare', `#${d.id} ${d.title}: ${r.sent.join(', ')}`);
        })
        .catch((e) => console.error('Reamintirea de semnare a eșuat:', e.message));
    }
  } catch (e) {
    console.error('Verificarea termenelor de semnare a eșuat:', e.message);
  }
}
setTimeout(remindDeadlines, 60000).unref();
setInterval(remindDeadlines, 30 * 60000).unref();

process.on('unhandledRejection', (e) => app.log.error(e));

// Oprire curată: cererile în curs se termină, apoi baza de date este închisă (jurnalul WAL este scris în fișier).
let stopping = false;
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`Oprire (${signal})…`);
  setTimeout(() => process.exit(1), 10000).unref();
  app.close().finally(() => {
    try {
      db.close();
    } catch {}
    process.exit(0);
  });
}
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

app.listen({ port: PORT, host: HOST }).then(
  () => console.log(`e-Management ANSC rulează pe http://localhost:${PORT}`),
  (err) => {
    console.error(err.code === 'EADDRINUSE' ? `Portul ${PORT} este deja folosit de alt program. Setați altul prin variabila PORT.` : err);
    process.exit(1);
  }
);
