'use strict';
// Serwer aplikacji treningowej (wielu użytkowników, role: admin / trener / podopieczny).
// Zero zależności npm: tylko moduły wbudowane w Node.js >= 22.13.
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const crypto = require('crypto');
const { open, tx } = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const TRUST_PROXY = process.env.TRUST_PROXY === '1'; // ustaw na 1 za nginx/Caddy/Render itp.
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const DB_FILE = path.join(DATA, 'trening.db');
const EX_FILE = path.join(DATA, 'exercises.json');
const IMG_DIR = path.join(DATA, 'img');
const SESSION_MS = 30 * 24 * 3600 * 1000;

// Otwarta baza ćwiczeń (domena publiczna / Unlicense): https://github.com/yuhonas/free-exercise-db
const EX_URLS = [
  'https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@main/dist/exercises.json',
  'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/dist/exercises.json',
];
const IMG_BASES = (process.env.IMG_BASES ? process.env.IMG_BASES.split(',') : [
  'https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@main/exercises/',
  'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/',
]).map((s) => (s.endsWith('/') ? s : s + '/'));

const FALLBACK = [
  ['Barbell_Squat', 'Barbell Squat', ['quadriceps'], 'barbell', 'Place the bar on your upper back. Squat down until thighs are parallel to the floor, then drive up.'],
  ['Barbell_Deadlift', 'Barbell Deadlift', ['lower back'], 'barbell', 'Keep a neutral spine, grip the bar and stand up by extending hips and knees.'],
  ['Barbell_Bench_Press', 'Barbell Bench Press', ['chest'], 'barbell', 'Lower the bar to mid-chest and press it back up until arms are extended.'],
  ['Overhead_Press', 'Overhead Press', ['shoulders'], 'barbell', 'Press the bar from shoulders overhead, keeping core tight.'],
  ['Pullups', 'Pull-ups', ['lats'], 'body only', 'Hang from a bar and pull your chin above it, then lower under control.'],
  ['Pushups', 'Push-ups', ['chest'], 'body only', 'Keep a straight line from head to heels, lower your chest to the floor and push up.'],
  ['Dumbbell_Bicep_Curl', 'Dumbbell Bicep Curl', ['biceps'], 'dumbbell', 'Curl the dumbbells up without swinging, then lower slowly.'],
  ['Triceps_Pushdown', 'Triceps Pushdown', ['triceps'], 'cable', 'Keep elbows at your sides and push the handle down until arms are straight.'],
  ['Bent_Over_Barbell_Row', 'Bent Over Barbell Row', ['middle back'], 'barbell', 'Hinge forward and row the bar toward your lower ribs.'],
  ['Romanian_Deadlift', 'Romanian Deadlift', ['hamstrings'], 'barbell', 'Push hips back with soft knees, lower the bar along legs, then return.'],
  ['Walking_Lunge', 'Walking Lunge', ['quadriceps'], 'body only', 'Step forward into a lunge and alternate legs.'],
  ['Plank', 'Plank', ['abdominals'], 'body only', 'Hold a straight body line on forearms and toes.'],
  ['Lateral_Raise', 'Dumbbell Lateral Raise', ['shoulders'], 'dumbbell', 'Raise the dumbbells to the sides to shoulder height, then lower.'],
  ['Calf_Raise', 'Standing Calf Raise', ['calves'], 'machine', 'Rise onto your toes, pause, then lower slowly.'],
].map(([id, name, muscles, equipment, text]) => ({
  id, name, equipment, primaryMuscles: muscles, secondaryMuscles: [], instructions: [text], images: [], level: 'beginner', category: 'strength',
}));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.mp4': 'video/mp4',
};

// ---------- Baza danych i pomocnicze ----------
fs.mkdirSync(DATA, { recursive: true });
const db = open(DB_FILE);
const stCache = new Map();
const q = (sql) => {
  let s = stCache.get(sql);
  if (!s) { s = db.prepare(sql); stCache.set(sql, s); }
  return s;
};

class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
const bad = (msg) => new HttpError(400, msg);

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v).slice(0, max) : '');
const firstNum = (v) => { const m = String(v).replace(',', '.').match(/\d+(\.\d+)?/); return m ? Number(m[0]) : 0; };
const toSecs = (v) => { const t = String(v).toLowerCase().replace(',', '.'); const n = firstNum(t); return n ? Math.round(/min/.test(t) ? n * 60 : n) : 0; };
const int = (v, min, max, def) => { const n = Math.round(Number(String(v).replace(',', '.'))); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
const num = (v, min, max, def) => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
const rid = () => crypto.randomBytes(6).toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const YT_RE = /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/|v\/))([\w-]{11})/;
const ytId = (u) => { u = String(u || '').trim(); const m = u.match(YT_RE); return m ? m[1] : /^[\w-]{11}$/.test(u) ? u : null; };
const okHttpUrl = (u) => /^https?:\/\/[^\s"'<>]{3,500}$/i.test(u);

const pub = (u) => ({
  id: u.id, username: u.username, name: u.name, role: u.role, trainerId: u.trainer_id,
  trainerName: u.trainer_name ?? null, active: !!u.active, mustChange: !!u.must_change,
  createdAt: u.created_at, lastWorkout: u.last_workout ?? null,
});

// ---------- Hasła i sesje ----------
const scrypt = (pw, salt) => new Promise((res, rej) => {
  crypto.scrypt(pw, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? rej(e) : res(k)));
});
async function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  const k = await scrypt(pw, salt);
  return `s1$${salt.toString('base64')}$${k.toString('base64')}`;
}
async function checkPw(pw, stored) {
  const [v, s, h] = String(stored).split('$');
  if (v !== 's1' || !s || !h) return false;
  const k = await scrypt(pw, Buffer.from(s, 'base64'));
  const hb = Buffer.from(h, 'base64');
  return hb.length === k.length && crypto.timingSafeEqual(hb, k);
}
let DUMMY_HASH = null; // wyrównuje czas odpowiedzi, gdy login nie istnieje

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const isHttps = (req) => !!req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
function cookieHeader(req, token, maxAgeSec) {
  return `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${isHttps(req) || process.env.COOKIE_SECURE === '1' ? '; Secure' : ''}`;
}
function newSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  q('INSERT INTO sessions (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)').run(sha(token), userId, now + SESSION_MS, now);
  return token;
}
function sessionUser(req) {
  const tok = parseCookies(req).sid;
  if (!tok || tok.length > 100) return null;
  const hash = sha(tok);
  const now = Date.now();
  const row = q(`SELECT u.*, s.expires_at AS s_exp FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`).get(hash, now);
  if (!row) return null;
  if (row.s_exp - now < SESSION_MS - 3600 * 1000) q('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(now + SESSION_MS, hash);
  return { user: row, hash };
}

// Ograniczanie prób logowania (w pamięci): 8 błędnych prób / 15 min na parę IP+login, 40 na samo IP
const fails = new Map();
const FAIL_WINDOW = 15 * 60 * 1000;
function failCount(key) {
  const e = fails.get(key);
  if (!e) return 0;
  if (Date.now() - e.t > FAIL_WINDOW) { fails.delete(key); return 0; }
  return e.n;
}
const addFail = (key) => { const e = fails.get(key); fails.set(key, { n: (e && Date.now() - e.t <= FAIL_WINDOW ? e.n : 0) + 1, t: e && Date.now() - e.t <= FAIL_WINDOW ? e.t : Date.now() }); };
setInterval(() => { for (const [k, e] of fails) if (Date.now() - e.t > FAIL_WINDOW) fails.delete(k); }, 60000).unref();
setInterval(() => { try { q('DELETE FROM sessions WHERE expires_at < ?').run(Date.now()); } catch { /* ignoruj */ } }, 3600 * 1000).unref();

function clientIp(req) {
  if (TRUST_PROXY) {
    const x = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
    if (x) return x;
  }
  return req.socket.remoteAddress || '?';
}

// ---------- Uprawnienia ----------
const getUserRow = (id) => q('SELECT u.*, t.name AS trainer_name FROM users u LEFT JOIN users t ON t.id = u.trainer_id WHERE u.id = ?').get(id);
const canManage = (me, target) => me.role === 'admin' || (me.role === 'trainer' && target.trainer_id === me.id);
function assertAccess(me, id) {
  const row = id ? getUserRow(id) : null;
  if (!row || !(me.id === row.id || canManage(me, row))) throw new HttpError(404, 'Nie znaleziono użytkownika');
  return row;
}
function canEditPlan(me, p) {
  if (me.role === 'admin' || p.owner_id === me.id) return true;
  if (me.role === 'trainer' && p.client_id) { const c = getUserRow(p.client_id); return !!c && c.trainer_id === me.id; }
  return false;
}
const canReadPlan = (me, p) => canEditPlan(me, p) || p.client_id === me.id;
function getPlanRow(id) {
  const p = q(`SELECT p.*, o.name AS owner_name, c.name AS client_name FROM plans p
               JOIN users o ON o.id = p.owner_id LEFT JOIN users c ON c.id = p.client_id WHERE p.id = ?`).get(id);
  if (!p) throw new HttpError(404, 'Nie znaleziono planu');
  return p;
}

// ---------- Walidacja danych planu ----------
function cleanItem(it) {
  it = it && typeof it === 'object' ? it : {};
  const v = str(it.video, 200);
  return {
    id: str(it.id, 24) || rid(), exId: str(it.exId, 80), name: str(it.name, 120) || 'Ćwiczenie',
    sets: int(it.sets, 1, 20, 3), reps: it.mode === 'time' ? String(Math.min(3600, toSecs(it.reps) || 30)) : str(it.reps, 20) || '10', weight: num(it.weight, 0, 1000, 0),
    rest: int(it.rest, 0, 900, 90), note: str(it.note, 500), video: ytId(v) ? v : '', mode: it.mode === 'time' ? 'time' : 'reps',
  };
}
function cleanPlan(d) {
  d = d && typeof d === 'object' ? d : {};
  return {
    info: typeof d.info === 'string' ? d.info.trim().slice(0, 4000) : '',
    days: (Array.isArray(d.days) ? d.days : []).slice(0, 14).map((day) => ({
      id: str(day && day.id, 24) || rid(), name: str(day && day.name, 60) || 'Dzień',
      items: (Array.isArray(day && day.items) ? day.items : []).slice(0, 40).map(cleanItem),
    })),
  };
}
function planOut(p, me, withData) {
  const data = JSON.parse(p.data);
  const out = {
    id: p.id, name: p.name, ownerId: p.owner_id, ownerName: p.owner_name, clientId: p.client_id, clientName: p.client_name || null,
    updatedAt: p.updated_at, canEdit: canEditPlan(me, p),
    days: data.days.map((d) => ({ id: d.id, name: d.name, count: d.items.length })),
  };
  if (withData) out.data = data;
  return out;
}

// ---------- Baza ćwiczeń ----------
let exCache = null;
let imgSet = new Set();
let lastDownloadTry = 0;
let downloading = null;

async function loadExercises() {
  if (exCache) return exCache;
  let raw = null;
  try { raw = JSON.parse(await fsp.readFile(EX_FILE, 'utf8')); } catch { /* brak pliku */ }
  const ok = Array.isArray(raw) && raw.length > 50;
  const arr = ok ? raw : FALLBACK;
  const slim = arr.map((e) => ({
    id: e.id, name: e.name, level: e.level, category: e.category, equipment: e.equipment || null,
    primaryMuscles: e.primaryMuscles || [], secondaryMuscles: e.secondaryMuscles || [],
    instructions: e.instructions || [], images: e.images || [],
  }));
  imgSet = new Set(slim.flatMap((e) => e.images));
  const buf = Buffer.from(JSON.stringify({ source: ok ? 'free-exercise-db' : 'fallback', exercises: slim }));
  exCache = { buf, gz: zlib.gzipSync(buf), ok };
  return exCache;
}
function downloadExercises() {
  if (downloading) return downloading;
  lastDownloadTry = Date.now();
  downloading = (async () => {
    for (const url of EX_URLS) {
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const arr = await r.json();
        if (!Array.isArray(arr) || arr.length < 50) throw new Error('nieprawidłowe dane');
        await fsp.writeFile(EX_FILE, JSON.stringify(arr));
        exCache = null; await loadExercises();
        console.log(`Pobrano bazę ćwiczeń: ${arr.length} pozycji`);
        return true;
      } catch (e) { console.warn('Nie udało się pobrać bazy z', url, '-', e.message); }
    }
    return false;
  })().finally(() => { downloading = null; });
  return downloading;
}

// ---------- Zdjęcia ćwiczeń: lokalny cache (serwer pobiera raz, wszyscy dostają z serwera) ----------
const imgInflight = new Map();
const imgMiss = new Map();
let upActive = 0;
const upWaiters = [];
async function limited(fn) {
  if (upActive >= 8) await new Promise((r) => upWaiters.push(r));
  upActive++;
  try { return await fn(); } finally { upActive--; const w = upWaiters.shift(); if (w) w(); }
}
async function getImage(rel) {
  const key = rel.replace(/\//g, '__');
  const file = path.join(IMG_DIR, key);
  try { await fsp.access(file); return file; } catch { /* nie ma w cache */ }
  if ((imgMiss.get(key) || 0) > Date.now()) return null;
  if (!imgInflight.has(key)) {
    imgInflight.set(key, limited(async () => {
      for (const base of IMG_BASES) {
        try {
          const r = await fetch(base + rel.split('/').map(encodeURIComponent).join('/'), { signal: AbortSignal.timeout(15000) });
          if (!r.ok) continue;
          const buf = Buffer.from(await r.arrayBuffer());
          if (!buf.length || buf.length > 5 * 1024 * 1024) continue;
          await fsp.mkdir(IMG_DIR, { recursive: true });
          const tmp = `${file}.${process.pid}.tmp`;
          await fsp.writeFile(tmp, buf);
          await fsp.rename(tmp, file);
          return file;
        } catch { /* następne źródło */ }
      }
      imgMiss.set(key, Date.now() + 60000);
      return null;
    }).finally(() => imgInflight.delete(key)));
  }
  return imgInflight.get(key);
}
async function serveImage(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname.slice(5)); } catch { return send(res, 400, 'Bad request'); }
  await loadExercises();
  if (rel.includes('..') || !imgSet.has(rel)) return send(res, 404, 'Not found');
  const file = await getImage(rel);
  if (!file) return send(res, 404, 'Not found');
  res.writeHead(200, {
    'content-type': MIME[path.extname(file).toLowerCase()] || 'image/jpeg',
    'cache-control': 'public, max-age=2592000, immutable', ...secHeaders(req),
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

// ---------- HTTP: odpowiedzi ----------
function secHeaders(req) {
  const h = {
    'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'DENY',
    'content-security-policy': "default-src 'self'; img-src 'self' data: https: http:; frame-src https://www.youtube-nocookie.com https://www.youtube.com; " +
      "style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  };
  if (isHttps(req)) h['strict-transport-security'] = 'max-age=31536000';
  return h;
}
function send(res, status, body, headers = {}) { res.writeHead(status, headers); res.end(body); }
function json(req, res, data, status = 200, cookies) {
  const h = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...secHeaders(req) };
  if (cookies && cookies.length) h['set-cookie'] = cookies;
  send(res, status, JSON.stringify(data), h);
}
function readJson(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    if (!/application\/json/i.test(req.headers['content-type'] || '')) return reject(new HttpError(415, 'Wymagany JSON'));
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Za duże dane')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const t = Buffer.concat(chunks).toString('utf8');
      if (!t) return resolve({});
      try { const o = JSON.parse(t); resolve(o && typeof o === 'object' ? o : {}); } catch { reject(bad('Nieprawidłowy JSON')); }
    });
    req.on('error', reject);
  });
}

// ---------- Pliki statyczne (wczytane do pamięci, gzip, ETag) ----------
const STATIC = new Map();
function loadStatic() {
  STATIC.clear();
  for (const f of fs.readdirSync(PUBLIC)) {
    const full = path.join(PUBLIC, f);
    if (!fs.statSync(full).isFile()) continue;
    const buf = fs.readFileSync(full);
    const ext = path.extname(f).toLowerCase();
    const compress = ['.html', '.js', '.css', '.json', '.webmanifest', '.svg'].includes(ext);
    STATIC.set('/' + f, {
      buf, gz: compress ? zlib.gzipSync(buf) : null, type: MIME[ext] || 'application/octet-stream',
      etag: '"' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20) + '"',
    });
  }
}
function serveStatic(req, res, pathname) {
  const f = STATIC.get(pathname === '/' ? '/index.html' : pathname);
  if (!f) return send(res, 404, 'Nie znaleziono', secHeaders(req));
  const h = { 'content-type': f.type, 'cache-control': 'no-cache', etag: f.etag, vary: 'accept-encoding', ...secHeaders(req) };
  if (req.headers['if-none-match'] === f.etag) return send(res, 304, '', h);
  if (pathname.endsWith('.mp4')) { // Safari odtwarza wideo tylko z serwera, który obsługuje zakresy bajtów
    h['accept-ranges'] = 'bytes';
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    if (m) {
      const from = Number(m[1]), to = Math.min(m[2] ? Number(m[2]) : Infinity, f.buf.length - 1);
      if (from > to) return send(res, 416, '', { ...h, 'content-range': `bytes */${f.buf.length}` });
      const part = f.buf.subarray(from, to + 1);
      return send(res, 206, req.method === 'HEAD' ? '' : part, { ...h, 'content-range': `bytes ${from}-${to}/${f.buf.length}`, 'content-length': part.length });
    }
  }
  const gz = f.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (gz) h['content-encoding'] = 'gzip';
  send(res, 200, req.method === 'HEAD' ? '' : gz ? f.gz : f.buf, h);
}

// ---------- Routing API ----------
const routes = [];
const route = (method, p, handler, opt = {}) => {
  routes.push({ method, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler, opt });
};

const validUsername = (u) => /^[a-z0-9._-]{3,32}$/i.test(u);
const validPassword = (p) => typeof p === 'string' && p.length >= 8 && p.length <= 128;

// --- logowanie ---
route('POST', '/api/login', async (ctx) => {
  const { body, req } = ctx;
  const username = str(body.username, 64);
  const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
  const ip = clientIp(req);
  const k1 = `${ip}|${username.toLowerCase()}`;
  if (failCount(k1) >= 8 || failCount(ip) >= 40) throw new HttpError(429, 'Zbyt wiele prób logowania. Spróbuj ponownie za kilkanaście minut.');
  const u = username ? q('SELECT * FROM users WHERE username = ?').get(username) : null;
  if (!DUMMY_HASH) DUMMY_HASH = await hashPw('dummy-password');
  const ok = await checkPw(password, u ? u.pass_hash : DUMMY_HASH);
  if (!u || !ok || !u.active) { addFail(k1); addFail(ip); throw new HttpError(401, 'Nieprawidłowy login lub hasło'); }
  fails.delete(k1);
  const token = newSession(u.id);
  ctx.cookies.push(cookieHeader(req, token, SESSION_MS / 1000));
  return { user: pub(getUserRow(u.id)) };
}, { public: true });

route('POST', '/api/logout', (ctx) => {
  q('DELETE FROM sessions WHERE token_hash = ?').run(ctx.sidHash);
  ctx.cookies.push(cookieHeader(ctx.req, '', 0));
  return { ok: true };
}, { allowMustChange: true });

route('GET', '/api/me', ({ me }) => ({ user: pub(getUserRow(me.id)) }), { allowMustChange: true });

route('POST', '/api/password', async ({ me, body, sidHash }) => {
  if (!validPassword(body.newPassword)) throw bad('Nowe hasło musi mieć od 8 do 128 znaków');
  if (!(await checkPw(String(body.oldPassword || ''), me.pass_hash))) throw new HttpError(403, 'Aktualne hasło jest nieprawidłowe');
  const h = await hashPw(body.newPassword);
  tx(db, () => {
    q('UPDATE users SET pass_hash = ?, must_change = 0 WHERE id = ?').run(h, me.id);
    q('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(me.id, sidHash);
  });
  return { ok: true };
}, { allowMustChange: true });

// --- użytkownicy ---
const LAST_W = '(SELECT MAX(w.date) FROM workouts w WHERE w.user_id = u.id)';
route('GET', '/api/users', ({ me }) => {
  const rows = me.role === 'admin'
    ? q(`SELECT u.*, t.name AS trainer_name, ${LAST_W} AS last_workout FROM users u LEFT JOIN users t ON t.id = u.trainer_id ORDER BY u.role, u.name COLLATE NOCASE`).all()
    : q(`SELECT u.*, NULL AS trainer_name, ${LAST_W} AS last_workout FROM users u WHERE u.trainer_id = ? ORDER BY u.name COLLATE NOCASE`).all(me.id);
  return { users: rows.map(pub) };
}, { roles: ['admin', 'trainer'] });

route('GET', '/api/users/:id', ({ me, params }) => {
  const row = assertAccess(me, int(params.id, 1, 1e9, 0));
  row.last_workout = q('SELECT MAX(date) AS d FROM workouts WHERE user_id = ?').get(row.id).d;
  return { user: { ...pub(row), coachMsg: row.coach_msg || '', coachMsgAt: row.coach_msg_at || null } };
});

route('POST', '/api/users', async ({ me, body }) => {
  let role = body.role === 'trainer' ? 'trainer' : 'client';
  let trainerId = null;
  if (me.role === 'trainer') { role = 'client'; trainerId = me.id; }
  else if (role === 'client') {
    trainerId = int(body.trainerId, 1, 1e9, 0);
    const t = trainerId ? getUserRow(trainerId) : null;
    if (!t || !['trainer', 'admin'].includes(t.role) || !t.active) throw bad('Wybierz trenera dla podopiecznego');
  }
  const username = str(body.username, 32), name = str(body.name, 80);
  if (!validUsername(username)) throw bad('Login: 3–32 znaków (litery, cyfry, kropka, myślnik, podkreślenie)');
  if (!name) throw bad('Podaj imię i nazwisko');
  if (!validPassword(body.password)) throw bad('Hasło tymczasowe musi mieć od 8 do 128 znaków');
  if (q('SELECT 1 FROM users WHERE username = ?').get(username)) throw new HttpError(409, 'Taki login już istnieje');
  const h = await hashPw(body.password);
  const r = q('INSERT INTO users (username,name,role,trainer_id,pass_hash,must_change,active,created_at) VALUES (?,?,?,?,?,1,1,?)')
    .run(username, name, role, trainerId, h, Date.now());
  return { user: pub(getUserRow(Number(r.lastInsertRowid))) };
}, { roles: ['admin', 'trainer'] });

route('PATCH', '/api/users/:id', async ({ me, params, body }) => {
  const target = assertAccess(me, int(params.id, 1, 1e9, 0));
  if (target.id === me.id && me.role !== 'admin') throw new HttpError(403, 'Brak uprawnień');
  if (me.role === 'client') throw new HttpError(403, 'Brak uprawnień');
  const sets = [], vals = [];
  if (body.name !== undefined) { const n = str(body.name, 80); if (!n) throw bad('Podaj imię i nazwisko'); sets.push('name = ?'); vals.push(n); }
  if (body.active !== undefined) {
    if (target.id === me.id) throw bad('Nie możesz dezaktywować własnego konta');
    sets.push('active = ?'); vals.push(body.active ? 1 : 0);
  }
  if (body.trainerId !== undefined) {
    if (me.role !== 'admin') throw new HttpError(403, 'Tylko admin zmienia trenera');
    const t = getUserRow(int(body.trainerId, 1, 1e9, 0));
    if (target.role !== 'client' || !t || !['trainer', 'admin'].includes(t.role)) throw bad('Nieprawidłowy trener');
    sets.push('trainer_id = ?'); vals.push(t.id);
  }
  if (body.password !== undefined) {
    if (!validPassword(body.password)) throw bad('Hasło tymczasowe musi mieć od 8 do 128 znaków');
    sets.push('pass_hash = ?', 'must_change = 1'); vals.push(await hashPw(body.password));
  }
  if (!sets.length) throw bad('Brak zmian');
  tx(db, () => {
    q(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...vals, target.id);
    if (body.password !== undefined || body.active === false) q('DELETE FROM sessions WHERE user_id = ?').run(target.id);
  });
  return { user: pub(getUserRow(target.id)) };
}, { roles: ['admin', 'trainer'] });

// --- plany ---
route('GET', '/api/plans', ({ me, query }) => {
  const c = query.get('client') || 'me';
  let rows;
  if (c === 'templates') {
    if (me.role === 'client') throw new HttpError(403, 'Brak uprawnień');
    rows = q(`SELECT p.*, o.name AS owner_name, NULL AS client_name FROM plans p JOIN users o ON o.id = p.owner_id
              WHERE p.owner_id = ? AND p.client_id IS NULL ORDER BY p.updated_at DESC`).all(me.id);
  } else {
    const id = c === 'me' ? me.id : int(c, 1, 1e9, 0);
    assertAccess(me, id);
    rows = q(`SELECT p.*, o.name AS owner_name, cl.name AS client_name FROM plans p JOIN users o ON o.id = p.owner_id
              JOIN users cl ON cl.id = p.client_id WHERE p.client_id = ? ORDER BY p.updated_at DESC`).all(id);
  }
  return { plans: rows.map((p) => planOut(p, me, false)) };
});

route('POST', '/api/plans', ({ me, body }) => {
  let clientId = null;
  if (me.role === 'client') clientId = me.id;
  else if (body.clientId) { assertAccess(me, int(body.clientId, 1, 1e9, 0)); clientId = int(body.clientId, 1, 1e9, 0); }
  const name = str(body.name, 80) || 'Nowy plan';
  const data = cleanPlan(body.data && body.data.days ? body.data : { days: [{ name: 'Dzień 1', items: [] }] });
  const now = Date.now();
  const r = q('INSERT INTO plans (owner_id,client_id,name,data,created_at,updated_at) VALUES (?,?,?,?,?,?)')
    .run(me.id, clientId, name, JSON.stringify(data), now, now);
  return { plan: planOut(getPlanRow(Number(r.lastInsertRowid)), me, true) };
});

route('GET', '/api/plans/:id', ({ me, params }) => {
  const p = getPlanRow(int(params.id, 1, 1e9, 0));
  if (!canReadPlan(me, p)) throw new HttpError(404, 'Nie znaleziono planu');
  return { plan: planOut(p, me, true) };
});

route('PUT', '/api/plans/:id', ({ me, params, body }) => {
  const p = getPlanRow(int(params.id, 1, 1e9, 0));
  if (!canReadPlan(me, p)) throw new HttpError(404, 'Nie znaleziono planu');
  if (!canEditPlan(me, p)) throw new HttpError(403, 'Ten plan jest tylko do odczytu');
  const name = str(body.name, 80) || p.name;
  const data = body.data ? cleanPlan(body.data) : JSON.parse(p.data);
  q('UPDATE plans SET name = ?, data = ?, updated_at = ? WHERE id = ?').run(name, JSON.stringify(data), Date.now(), p.id);
  return { ok: true };
});

route('DELETE', '/api/plans/:id', ({ me, params }) => {
  const p = getPlanRow(int(params.id, 1, 1e9, 0));
  if (!canReadPlan(me, p)) throw new HttpError(404, 'Nie znaleziono planu');
  if (!canEditPlan(me, p)) throw new HttpError(403, 'Ten plan jest tylko do odczytu');
  q('DELETE FROM plans WHERE id = ?').run(p.id);
  return { ok: true };
});

route('POST', '/api/plans/:id/copy', ({ me, params, body }) => {
  const p = getPlanRow(int(params.id, 1, 1e9, 0));
  if (!canReadPlan(me, p)) throw new HttpError(404, 'Nie znaleziono planu');
  let clientId = null;
  if (me.role === 'client') clientId = me.id;
  else if (body.clientId) { clientId = int(body.clientId, 1, 1e9, 0); assertAccess(me, clientId); }
  const data = JSON.parse(p.data);
  data.days.forEach((d) => { d.id = rid(); d.items.forEach((i) => { i.id = rid(); }); });
  const now = Date.now();
  const r = q('INSERT INTO plans (owner_id,client_id,name,data,created_at,updated_at) VALUES (?,?,?,?,?,?)')
    .run(me.id, clientId, str(body.name, 80) || p.name, JSON.stringify(data), now, now);
  return { plan: planOut(getPlanRow(Number(r.lastInsertRowid)), me, false) };
});

// --- treningi (historia) ---
route('GET', '/api/workouts', ({ me, query }) => {
  const uid = query.get('user') && query.get('user') !== 'me' ? int(query.get('user'), 1, 1e9, 0) : me.id;
  assertAccess(me, uid);
  const limit = int(query.get('limit'), 1, 200, 50);
  const rows = q('SELECT * FROM workouts WHERE user_id = ? ORDER BY date DESC LIMIT ?').all(uid, limit);
  return {
    workouts: rows.map((w) => ({ id: w.id, planId: w.plan_id, planName: w.plan_name, dayName: w.day_name, date: w.date, minutes: w.minutes, entries: JSON.parse(w.data), comment: w.comment || '', feel: w.feel || null, records: w.records ? JSON.parse(w.records) : [] })),
  };
});

// statystyki: lekkie podsumowanie treningów (kalendarz) + postępy w ćwiczeniach
route('GET', '/api/stats', ({ me, query }) => {
  const uid = query.get('user') && query.get('user') !== 'me' ? int(query.get('user'), 1, 1e9, 0) : me.id;
  const row = assertAccess(me, uid);
  const rows = q('SELECT id, plan_name, day_name, date, minutes, data, comment, feel, records FROM workouts WHERE user_id = ? ORDER BY date DESC LIMIT 1500').all(uid);
  const exs = new Map();
  const workouts = rows.map((w) => {
    const entries = JSON.parse(w.data);
    let sets = 0, volume = 0;
    for (const en of entries) {
      let top = null, vol = 0;
      const t = en.mode === 'time';
      for (const st of en.sets) {
        const reps = t ? toSecs(st.reps) : firstNum(st.reps), kg = t ? 0 : Number(st.weight) || 0;
        sets++; volume += reps * kg; vol += reps * kg;
        if (t ? reps > 0 && (!top || reps > top.reps) : kg > 0 && (!top || kg > top.kg || (kg === top.kg && reps > top.reps))) top = { kg, reps };
      }
      const key = (t ? 't:' : '') + (en.exId || en.name);
      let e = exs.get(key);
      if (!e) { e = { exId: en.exId, name: en.name, mode: t ? 'time' : 'reps', count: 0, points: [] }; exs.set(key, e); }
      e.count++;
      if (top && t && e.points.length < 60) e.points.push({ date: w.date, secs: top.reps });
      else if (top && e.points.length < 60) e.points.push({ date: w.date, kg: top.kg, reps: top.reps, vol: Math.round(vol), e1rm: top.reps > 0 && top.reps <= 12 ? Math.round(top.kg * (1 + top.reps / 30) * 10) / 10 : null });
    }
    return { id: w.id, date: w.date, planName: w.plan_name, dayName: w.day_name, minutes: w.minutes, exercises: entries.length, sets, volume: Math.round(volume), comment: w.comment || '', feel: w.feel || null, records: w.records ? JSON.parse(w.records) : [] };
  });
  const exercises = [...exs.values()].filter((e) => e.points.length).sort((a, b) => b.count - a.count).slice(0, 40)
    .map((e) => ({ ...e, points: e.points.slice().reverse() }));
  return { user: { id: row.id, name: row.name }, workouts, exercises };
});

route('POST', '/api/workouts', ({ me, body }) => {
  const entries = (Array.isArray(body.entries) ? body.entries : []).slice(0, 60).map((e) => ({
    exId: str(e && e.exId, 80), name: str(e && e.name, 120) || 'Ćwiczenie', mode: e && e.mode === 'time' ? 'time' : 'reps',
    sets: (Array.isArray(e && e.sets) ? e.sets : []).slice(0, 30).map((s) => ({ reps: str(s && s.reps, 20), weight: num(s && s.weight, 0, 2000, 0) })),
  })).filter((e) => e.sets.length);
  if (!entries.length) throw bad('Brak ukończonych serii');
  // rekordy: najcięższa seria w ćwiczeniu przebija dotychczasową (tylko gdy ćwiczenie było już wykonywane z ciężarem)
  const best = new Map();
  for (const row of q('SELECT data FROM workouts WHERE user_id = ? ORDER BY date DESC LIMIT 500').all(me.id)) {
    for (const en of JSON.parse(row.data)) for (const st of en.sets) {
      const t = en.mode === 'time', kg = t ? 0 : Number(st.weight) || 0, reps = t ? toSecs(st.reps) : firstNum(st.reps), k = (t ? 't:' : '') + (en.exId || en.name), b = best.get(k);
      if ((t ? reps > 0 : kg > 0) && (!b || kg > b.kg || (kg === b.kg && reps > b.reps))) best.set(k, { kg, reps });
    }
  }
  const records = [];
  for (const en of entries) {
    let top = null;
    const t = en.mode === 'time';
    for (const st of en.sets) { const kg = t ? 0 : st.weight, reps = t ? toSecs(st.reps) : firstNum(st.reps); if ((t ? reps > 0 : kg > 0) && (!top || kg > top.kg || (kg === top.kg && reps > top.reps))) top = { kg, reps }; }
    const b = best.get((t ? 't:' : '') + (en.exId || en.name));
    if (top && b && (top.kg > b.kg || (top.kg === b.kg && top.reps > b.reps))) records.push(t ? { name: en.name, mode: 'time', secs: top.reps, prevSecs: b.reps } : { name: en.name, kg: top.kg, reps: top.reps, prevKg: b.kg, prevReps: b.reps });
  }
  const r = q('INSERT INTO workouts (user_id,plan_id,plan_name,day_name,date,minutes,data,comment,feel,records) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(me.id, int(body.planId, 1, 1e9, null), str(body.planName, 80), str(body.dayName, 60), Date.now(), int(body.minutes, 0, 1440, 0), JSON.stringify(entries),
      str(body.comment, 500), int(body.feel, 1, 5, null), records.length ? JSON.stringify(records) : null);
  return { id: Number(r.lastInsertRowid), records };
});

route('DELETE', '/api/workouts/:id', ({ me, params }) => {
  const w = q('SELECT * FROM workouts WHERE id = ?').get(int(params.id, 1, 1e9, 0));
  if (!w || (w.user_id !== me.id && me.role !== 'admin')) throw new HttpError(404, 'Nie znaleziono treningu');
  q('DELETE FROM workouts WHERE id = ?').run(w.id);
  return { ok: true };
});

// --- pomiary ciała ---
const MEASURE_FIELDS = { weight: [20, 400], chest: [30, 250], waist: [30, 250], hips: [30, 250], arm: [10, 120], thigh: [20, 150] };
route('GET', '/api/measures', ({ me, query }) => {
  const uid = query.get('user') && query.get('user') !== 'me' ? int(query.get('user'), 1, 1e9, 0) : me.id;
  assertAccess(me, uid);
  return { measures: q('SELECT * FROM measures WHERE user_id = ? ORDER BY date DESC LIMIT 400').all(uid).map((m) => ({ id: m.id, date: m.date, weight: m.weight, chest: m.chest, waist: m.waist, hips: m.hips, arm: m.arm, thigh: m.thigh })) };
});
route('POST', '/api/measures', ({ me, body }) => {
  const v = {};
  for (const [k, [lo, hi]] of Object.entries(MEASURE_FIELDS)) {
    if (body[k] === undefined || body[k] === null || body[k] === '') { v[k] = null; continue; }
    const n = Number(String(body[k]).replace(',', '.'));
    if (!Number.isFinite(n) || n < lo || n > hi) throw bad(`Nieprawidłowa wartość: ${k} (dozwolone ${lo}-${hi})`);
    v[k] = Math.round(n * 10) / 10;
  }
  if (Object.values(v).every((x) => x === null)) throw bad('Wpisz przynajmniej jedną wartość');
  const r = q('INSERT INTO measures (user_id,date,weight,chest,waist,hips,arm,thigh) VALUES (?,?,?,?,?,?,?,?)').run(me.id, Date.now(), v.weight, v.chest, v.waist, v.hips, v.arm, v.thigh);
  return { id: Number(r.lastInsertRowid) };
});
route('DELETE', '/api/measures/:id', ({ me, params }) => {
  const m = q('SELECT * FROM measures WHERE id = ?').get(int(params.id, 1, 1e9, 0));
  if (!m || (m.user_id !== me.id && me.role !== 'admin')) throw new HttpError(404, 'Nie znaleziono pomiaru');
  q('DELETE FROM measures WHERE id = ?').run(m.id);
  return { ok: true };
});

// --- wiadomość trenera dla podopiecznego ---
route('GET', '/api/message', ({ me }) => {
  const r = q('SELECT u.coach_msg, u.coach_msg_at, t.name AS tname FROM users u LEFT JOIN users t ON t.id = u.trainer_id WHERE u.id = ?').get(me.id);
  return { text: r.coach_msg || '', at: r.coach_msg_at || null, from: r.tname || '' };
});
route('PUT', '/api/users/:id/message', ({ me, params, body }) => {
  const target = assertAccess(me, int(params.id, 1, 1e9, 0));
  if (me.role === 'client' || target.role !== 'client') throw new HttpError(403, 'Brak uprawnień');
  const text = str(body.text, 1000);
  q('UPDATE users SET coach_msg = ?, coach_msg_at = ? WHERE id = ?').run(text || null, text ? Date.now() : null, target.id);
  return { ok: true };
});

// --- własne ćwiczenia i filmy ---
route('GET', '/api/custom', ({ me }) => {
  const rows = q('SELECT * FROM custom_exercises WHERE owner_id = ? OR owner_id = ?').all(me.id, me.role === 'client' && me.trainer_id ? me.trainer_id : me.id);
  return { exercises: rows.map((r) => ({ ...JSON.parse(r.data), id: r.id, ownerId: r.owner_id, custom: true })) };
});
// Zdjęcia własnego ćwiczenia: adres http(s) albo ścieżka zdjęcia z bazy ćwiczeń (przy kopiowaniu ćwiczenia z bazy)
function cleanImages(body) {
  const list = Array.isArray(body.images) ? body.images : body.image ? [body.image] : [];
  return list.slice(0, 2).map((x) => str(x, 500)).filter((x) => x && (okHttpUrl(x) || (!x.includes('..') && imgSet.has(x))));
}
function customData(body) {
  const name = str(body.name, 120);
  if (!name) throw bad('Podaj nazwę ćwiczenia');
  return {
    name, primaryMuscles: [str(body.muscle, 40)].filter(Boolean), secondaryMuscles: [], equipment: str(body.equipment, 40) || null,
    instructions: (Array.isArray(body.instructions) ? body.instructions : []).slice(0, 30).map((s) => str(s, 400)).filter(Boolean),
    images: cleanImages(body), category: 'custom', mode: body.mode === 'time' ? 'time' : 'reps',
  };
}
route('PUT', '/api/custom/:id', ({ me, params, body }) => {
  const r = q('SELECT * FROM custom_exercises WHERE id = ?').get(params.id);
  if (!r || (r.owner_id !== me.id && me.role !== 'admin')) throw new HttpError(404, 'Nie znaleziono ćwiczenia');
  const data = customData(body);
  q('UPDATE custom_exercises SET data = ? WHERE id = ?').run(JSON.stringify(data), r.id);
  return { exercise: { ...data, id: r.id, ownerId: r.owner_id, custom: true } };
});

// Domyślne parametry ćwiczenia (trener ustawia raz, przy dodawaniu do planu są kopiowane i można je zmienić w planie)
const cleanDefaults = (b) => ({
  sets: int(b.sets, 1, 20, 3), reps: b.mode === 'time' ? String(Math.min(3600, toSecs(b.reps) || 30)) : str(b.reps, 20) || '10', weight: num(b.weight, 0, 1000, 0), rest: int(b.rest, 0, 900, 90), note: str(b.note, 500),
  mode: b.mode === 'time' ? 'time' : 'reps',
});
route('GET', '/api/defaults', ({ me }) => {
  const map = {};
  for (const r of q('SELECT * FROM exercise_defaults WHERE owner_id = ?').all(me.id)) map[r.ex_id] = JSON.parse(r.data);
  return { defaults: map };
});
route('PUT', '/api/defaults/:exId', ({ me, params, body }) => {
  const exId = str(params.exId, 80);
  if (!exId) throw bad('Brak ćwiczenia');
  if (body.clear) q('DELETE FROM exercise_defaults WHERE owner_id = ? AND ex_id = ?').run(me.id, exId);
  else q('INSERT OR REPLACE INTO exercise_defaults (owner_id,ex_id,data) VALUES (?,?,?)').run(me.id, exId, JSON.stringify(cleanDefaults(body)));
  return { defaults: body.clear ? null : cleanDefaults(body) };
});

route('POST', '/api/custom', ({ me, body }) => {
  const data = customData(body);
  const id = 'c_' + rid();
  q('INSERT INTO custom_exercises (id,owner_id,data) VALUES (?,?,?)').run(id, me.id, JSON.stringify(data));
  const vid = str(body.video, 200);
  if (vid && ytId(vid)) q('INSERT OR REPLACE INTO videos (owner_id,ex_id,url) VALUES (?,?,?)').run(me.id, id, vid);
  return { exercise: { ...data, id, ownerId: me.id, custom: true } };
});
route('DELETE', '/api/custom/:id', ({ me, params }) => {
  const r = q('SELECT * FROM custom_exercises WHERE id = ?').get(params.id);
  if (!r || (r.owner_id !== me.id && me.role !== 'admin')) throw new HttpError(404, 'Nie znaleziono ćwiczenia');
  q('DELETE FROM custom_exercises WHERE id = ?').run(r.id);
  q('DELETE FROM videos WHERE ex_id = ?').run(r.id);
  q('DELETE FROM exercise_defaults WHERE ex_id = ?').run(r.id);
  return { ok: true };
});

route('GET', '/api/videos', ({ me }) => {
  const map = {};
  if (me.role === 'client' && me.trainer_id) for (const v of q('SELECT * FROM videos WHERE owner_id = ?').all(me.trainer_id)) map[v.ex_id] = v.url;
  for (const v of q('SELECT * FROM videos WHERE owner_id = ?').all(me.id)) map[v.ex_id] = v.url;
  return { videos: map };
});
route('PUT', '/api/videos/:exId', ({ me, params, body }) => {
  const exId = str(params.exId, 80);
  const url = str(body.url, 200);
  if (!exId) throw bad('Brak ćwiczenia');
  if (!url) q('DELETE FROM videos WHERE owner_id = ? AND ex_id = ?').run(me.id, exId);
  else if (!ytId(url)) throw bad('To nie wygląda na link do YouTube');
  else q('INSERT OR REPLACE INTO videos (owner_id,ex_id,url) VALUES (?,?,?)').run(me.id, exId, url);
  return { ok: true };
});

route('GET', '/api/exercises', async ({ req, res }) => {
  const ex = await loadExercises();
  if (!ex.ok && Date.now() - lastDownloadTry > 60000) downloadExercises();
  const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  send(res, 200, gz ? ex.gz : ex.buf, {
    'content-type': 'application/json; charset=utf-8', 'cache-control': ex.ok ? 'private, no-cache' : 'no-store',
    ...(gz ? { 'content-encoding': 'gzip' } : {}), ...secHeaders(req),
  });
});

async function handleApi(req, res, url) {
  const origin = req.headers.origin;
  if (origin && req.method !== 'GET' && req.method !== 'HEAD') {
    let same = false;
    try { same = new URL(origin).host === req.headers.host; } catch { /* zły origin */ }
    if (!same) throw new HttpError(403, 'Nieprawidłowe źródło żądania');
  }
  let matched = false;
  for (const r of routes) {
    const m = r.re.exec(url.pathname);
    if (!m) continue;
    matched = true;
    if (r.method !== req.method) continue;
    const params = {};
    for (const [k, v] of Object.entries(m.groups || {})) { try { params[k] = decodeURIComponent(v); } catch { throw bad('Nieprawidłowy adres'); } }
    const ctx = { req, res, url, query: url.searchParams, params, cookies: [], body: {} };
    if (!r.opt.public) {
      const s = sessionUser(req);
      if (!s) throw new HttpError(401, 'Zaloguj się');
      ctx.me = s.user; ctx.sidHash = s.hash;
      if (s.user.must_change && !r.opt.allowMustChange) throw new HttpError(403, 'Najpierw ustaw nowe hasło', 'must_change');
      if (r.opt.roles && !r.opt.roles.includes(s.user.role)) throw new HttpError(403, 'Brak uprawnień');
    }
    if (['POST', 'PUT', 'PATCH'].includes(req.method)) ctx.body = await readJson(req);
    const out = await r.handler(ctx);
    if (!res.headersSent) json(req, res, out === undefined ? { ok: true } : out, 200, ctx.cookies);
    return;
  }
  throw new HttpError(matched ? 405 : 404, matched ? 'Metoda niedozwolona' : 'Nie znaleziono');
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/healthz') { q('SELECT 1').get(); return json(req, res, { ok: true }); }
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    if (url.pathname.startsWith('/img/')) return await serveImage(req, res, url.pathname);
    return serveStatic(req, res, url.pathname);
  } catch (e) {
    if (e instanceof HttpError) {
      if (!res.headersSent) json(req, res, { error: e.message, code: e.code }, e.status);
      return;
    }
    console.error(e);
    if (!res.headersSent) json(req, res, { error: 'Błąd serwera' }, 500); else res.end();
  }
});
server.requestTimeout = 30000;
server.headersTimeout = 15000;
server.keepAliveTimeout = 65000;

// ---------- Start, administracja z wiersza poleceń ----------
async function bootstrapAdmin() {
  if (q('SELECT COUNT(*) AS c FROM users').get().c) return;
  const username = process.env.ADMIN_USER || 'admin';
  let pw = process.env.ADMIN_PASSWORD;
  const generated = !pw;
  if (generated) pw = crypto.randomBytes(9).toString('base64url');
  if (!validPassword(pw)) { console.error('ADMIN_PASSWORD musi mieć od 8 do 128 znaków'); process.exit(1); }
  q('INSERT INTO users (username,name,role,trainer_id,pass_hash,must_change,active,created_at) VALUES (?,?,?,?,?,?,1,?)')
    .run(username, 'Administrator', 'admin', null, await hashPw(pw), generated ? 1 : 0, Date.now());
  console.log('\n==============================================');
  console.log(' Utworzono konto administratora');
  console.log(`   login: ${username}`);
  if (generated) console.log(`   hasło: ${pw}   (tymczasowe – zmienisz je po pierwszym logowaniu)`);
  else console.log('   hasło: ustawione ze zmiennej ADMIN_PASSWORD');
  console.log('==============================================\n');
}

async function cli() {
  const a = process.argv.slice(2);
  if (a[0] === '--fetch-only') { process.exit((await downloadExercises()) ? 0 : 1); }
  if (a[0] === '--prefetch-images') {
    await loadExercises();
    const list = [...imgSet];
    let done = 0, fail = 0;
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (list.length) {
        const rel = list.pop();
        (await getImage(rel)) ? done++ : fail++;
        if ((done + fail) % 100 === 0) console.log(`Zdjęcia: ${done} OK, ${fail} błędów`);
      }
    }));
    console.log(`Gotowe. Zdjęcia: ${done} OK, ${fail} błędów (uruchom ponownie, by spróbować jeszcze raz).`);
    process.exit(0);
  }
  if (a[0] === '--reset-password') {
    const [, user, pw] = a;
    if (!user || !validPassword(pw)) { console.error('Użycie: node server.js --reset-password <login> <nowe-hasło (min. 8 znaków)>'); process.exit(1); }
    const u = q('SELECT id FROM users WHERE username = ?').get(user);
    if (!u) { console.error('Nie ma takiego użytkownika'); process.exit(1); }
    q('UPDATE users SET pass_hash = ?, must_change = 1, active = 1 WHERE id = ?').run(await hashPw(pw), u.id);
    q('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    console.log('Hasło zmienione. Przy logowaniu trzeba będzie ustawić nowe.');
    process.exit(0);
  }
  if (a[0] === '--import-plan') {
    // node server.js --import-plan plik.json [login-podopiecznego]
    const [, file, login] = a;
    if (!file) { console.error('Użycie: node server.js --import-plan <plik.json> [login-podopiecznego]'); process.exit(1); }
    let spec;
    try { spec = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error('Nie można wczytać pliku:', e.message); process.exit(1); }
    let client = null, owner;
    if (login) {
      client = q('SELECT * FROM users WHERE username = ?').get(login);
      if (!client) { console.error(`Nie ma użytkownika „${login}”. Najpierw załóż konto (Użytkownicy → + Podopieczny).`); process.exit(1); }
      if (client.role !== 'client') { console.error(`„${login}” nie jest kontem podopiecznego.`); process.exit(1); }
      owner = q('SELECT * FROM users WHERE id = ?').get(client.trainer_id);
    } else owner = q("SELECT * FROM users WHERE role = 'admin' AND active = 1 ORDER BY id LIMIT 1").get();
    if (!owner) { console.error('Nie znaleziono właściciela planu (trenera/admina).'); process.exit(1); }
    const planName = str(spec.name, 80) || 'Zaimportowany plan';
    const dup = client
      ? q('SELECT 1 FROM plans WHERE owner_id = ? AND client_id = ? AND name = ?').get(owner.id, client.id, planName)
      : q('SELECT 1 FROM plans WHERE owner_id = ? AND client_id IS NULL AND name = ?').get(owner.id, planName);
    if (dup) { console.error(`Plan „${planName}” już istnieje. Zmień nazwę w pliku albo usuń istniejący plan w aplikacji.`); process.exit(1); }
    let createdEx = 0, matched = 0;
    const dbByName = new Map();
    try {
      for (const e of JSON.parse(fs.readFileSync(EX_FILE, 'utf8'))) dbByName.set(String(e.name).toLowerCase(), e.id);
    } catch { console.warn('Uwaga: brak data/exercises.json - ćwiczenia nie zostaną dopasowane do bazy (uruchom najpierw serwer, żeby pobrał bazę).'); }
    const byName = new Map(q('SELECT * FROM custom_exercises WHERE owner_id = ?').all(owner.id).map((r) => [JSON.parse(r.data).name.toLowerCase(), r.id]));
    const planId = tx(db, () => {
      const days = (Array.isArray(spec.days) ? spec.days : []).map((day) => ({
        name: day.name,
        items: (Array.isArray(day.items) ? day.items : []).map((it) => {
          const name = str(it.name, 120);
          const dbId = dbByName.get(String(it.dbName || it.name).toLowerCase());
          let exId = dbId || byName.get(name.toLowerCase());
          if (dbId) matched++;
          if (!exId) {
            exId = 'c_' + rid();
            const data = { name, primaryMuscles: it.muscle ? [str(it.muscle, 40)] : [], secondaryMuscles: [], equipment: null, mode: it.mode === 'time' ? 'time' : 'reps', instructions: [].concat(it.description || it.instructions || []).map((x) => str(x, 400)).filter(Boolean), images: [], category: 'custom' };
            q('INSERT INTO custom_exercises (id,owner_id,data) VALUES (?,?,?)').run(exId, owner.id, JSON.stringify(data));
            byName.set(name.toLowerCase(), exId); createdEx++;
          }
          if (it.video && ytId(it.video)) q('INSERT OR IGNORE INTO videos (owner_id,ex_id,url) VALUES (?,?,?)').run(owner.id, exId, it.video);
          if (dbId && it.mode === 'time') q('INSERT OR IGNORE INTO exercise_defaults (owner_id,ex_id,data) VALUES (?,?,?)').run(owner.id, dbId, JSON.stringify(cleanDefaults({ sets: it.sets, reps: it.reps, weight: 0, rest: it.rest, note: '', mode: 'time' })));
          return { exId, name, sets: it.sets, reps: it.reps, weight: it.weight || 0, rest: it.rest, note: it.note, video: it.video || '', mode: it.mode };
        }),
      }));
      const data = cleanPlan({ info: spec.info, days });
      const now = Date.now();
      return Number(q('INSERT INTO plans (owner_id,client_id,name,data,created_at,updated_at) VALUES (?,?,?,?,?,?)')
        .run(owner.id, client ? client.id : null, planName, JSON.stringify(data), now, now).lastInsertRowid);
    });
    const d = JSON.parse(q('SELECT data FROM plans WHERE id = ?').get(planId).data).days;
    console.log(`Zaimportowano plan „${planName}” ${client ? `dla: ${client.name} (@${client.username})` : 'jako szablon'} (właściciel: ${owner.name}).`);
    console.log(`Dni: ${d.map((x) => `${x.name} (${x.items.length} ćwiczeń)`).join(', ')}. Dopasowane do bazy (zdjęcia + opis): ${matched} poz., własne nowe: ${createdEx}.`);
    process.exit(0);
  }
  if (a[0] === '--backup') {
    const out = path.join(DATA, `kopia-${new Date().toISOString().slice(0, 10)}.db`);
    try { fs.unlinkSync(out); } catch { /* brak */ }
    db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
    console.log('Kopia zapasowa zapisana:', out);
    process.exit(0);
  }
}

async function main() {
  await cli();
  loadStatic();
  await bootstrapAdmin();
  const ex = await loadExercises();
  if (!ex.ok) downloadExercises();
  server.listen(PORT, HOST, () => {
    console.log(`Aplikacja treningowa działa:\n  http://localhost:${PORT}`);
    for (const list of Object.values(os.networkInterfaces())) {
      for (const n of list || []) if (n.family === 'IPv4' && !n.internal) console.log(`  http://${n.address}:${PORT}`);
    }
    console.log('');
  });
  const stop = () => { server.close(() => { try { db.close(); } catch { /* ignoruj */ } process.exit(0); }); setTimeout(() => process.exit(0), 5000).unref(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
process.on('unhandledRejection', (e) => console.error('unhandledRejection', e));
main();
