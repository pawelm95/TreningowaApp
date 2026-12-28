(() => {
'use strict';

// ====== Tłumaczenia ======
const PL_MUSCLE = {
  abdominals: 'brzuch', abductors: 'odwodziciele', adductors: 'przywodziciele', biceps: 'biceps', calves: 'łydki',
  chest: 'klatka piersiowa', forearms: 'przedramiona', glutes: 'pośladki', hamstrings: 'dwugłowe uda',
  lats: 'najszersze grzbietu', 'lower back': 'dolne plecy', 'middle back': 'środek pleców', neck: 'kark',
  quadriceps: 'czworogłowe uda', shoulders: 'barki', traps: 'kaptury', triceps: 'triceps',
};
const PL_EQUIP = {
  'body only': 'masa ciała', machine: 'maszyna', other: 'inne', 'foam roll': 'roller', kettlebells: 'kettlebell',
  dumbbell: 'hantle', cable: 'wyciąg', barbell: 'sztanga', bands: 'gumy', 'medicine ball': 'piłka lekarska',
  'exercise ball': 'piłka gimnastyczna', 'e-z curl bar': 'gryf łamany',
};
const ROLE_PL = { admin: 'Administrator', trainer: 'Trener', client: 'Podopieczny' };
const tm = (m) => PL_MUSCLE[m] || m;
const te = (e) => PL_EQUIP[e] || e || '—';

// ====== Stan ======
let me = null;
let EXBASE = [], EX = [], EXMAP = new Map(), EXSOURCE = '', CUSTOM = [], VIDEOS = {};
let PLAN = null, USERS = [], WK = null;
let pickCb = null, chooseCb = null, editCtx = null, customCtx = null, CREDS = '';
let DEFAULTS = {};
const ui = { q: '', muscle: '', equip: '', src: '', limit: 40, usersQ: '' };

// ====== Pomocnicze ======
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const num = (v, d = 0) => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : d; };
const imgUrl = (p) => (/^https?:/.test(p) ? p : '/img/' + p.split('/').map(encodeURIComponent).join('/'));
const sumItems = (days) => days.reduce((n, d) => n + d.count, 0);

function ytId(u) {
  if (!u) return null;
  u = String(u).trim();
  const m = u.match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/|v\/))([\w-]{11})/);
  if (m) return m[1];
  return /^[\w-]{11}$/.test(u) ? u : null;
}
function linkify(t) {
  return esc(t).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
}
function ago(ts) {
  if (!ts) return 'brak treningów';
  const d = Math.floor((Date.now() - ts) / 86400000);
  return d <= 0 ? 'trening: dziś' : d === 1 ? 'trening: wczoraj' : `trening: ${d} dni temu`;
}
const fmtDate = (ts) => new Date(ts).toLocaleString('pl-PL', { dateStyle: 'medium', timeStyle: 'short' });
function genPw() {
  const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.getRandomValues(new Uint32Array(10)), (x) => a[x % a.length]).join('');
}
function slugName(n) {
  return n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').toLowerCase()
    .trim().replace(/\s+/g, '.').replace(/[^a-z0-9._-]/g, '').slice(0, 32);
}
function avatar(u, cls = '') {
  const ini = u.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  return `<div class="av ${cls}" style="background:hsl(${(u.id * 47) % 360} 50% 40%)">${esc(ini)}</div>`;
}

let toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3000);
}

// ====== API ======
async function api(method, url, body) {
  const hasBody = method !== 'GET' && method !== 'DELETE';
  const r = await fetch(url, {
    method, credentials: 'same-origin',
    headers: hasBody ? { 'content-type': 'application/json' } : {},
    body: hasBody ? JSON.stringify(body === undefined ? {} : body) : undefined,
  });
  let data = null;
  try { data = await r.json(); } catch { /* brak treści */ }
  if (r.status === 401 && url !== '/api/login') {
    if (me) { me = null; showLogin('Sesja wygasła. Zaloguj się ponownie.'); }
    throw new Error('Sesja wygasła');
  }
  if (r.status === 403 && data && data.code === 'must_change' && me) { me.mustChange = true; showForce(); throw new Error(data.error); }
  if (!r.ok) throw new Error((data && data.error) || `Błąd ${r.status}`);
  return data;
}

// ====== Okna modalne ======
function rm(bk) {
  bk.remove();
  if (!document.querySelector('.bk')) document.body.classList.remove('noscroll');
}
function modal(html, cls = '') {
  const bk = document.createElement('div');
  bk.className = 'bk';
  bk.innerHTML = `<div class="sheet ${cls}"><button class="x" data-act="closeModal" aria-label="Zamknij">✕</button>${html}</div>`;
  bk.addEventListener('click', (e) => { if (e.target === bk) rm(bk); });
  document.body.appendChild(bk);
  document.body.classList.add('noscroll');
  return bk;
}
function closeModal() {
  const all = document.querySelectorAll('.bk');
  if (all.length) rm(all[all.length - 1]);
}
const topModal = () => [...document.querySelectorAll('.bk')].pop();

// ====== Ćwiczenia i media ======
function rebuildEx() {
  EX = [...CUSTOM, ...EXBASE];
  EXMAP = new Map(EX.map((e) => [e.id, e]));
}
const videoOf = (exId, own) => own || VIDEOS[exId] || '';

function exMedia(e) {
  const imgs = ((e && e.images) || []).slice(0, 2);
  return `<div class="media ${imgs.length > 1 ? 'flip' : ''}">${imgs.map((i) => `<img src="${esc(imgUrl(i))}" alt="" loading="lazy" data-fb="1">`).join('')}</div>`;
}
function thumb(e) {
  const i = ((e && e.images) || [])[0];
  return `<div class="th">${i ? `<img src="${esc(imgUrl(i))}" alt="" loading="lazy" data-fb="1">` : ''}</div>`;
}
// brakujące zdjęcie: usuń element, CSS pokaże ikonę zastępczą
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG' && e.target.dataset.fb) e.target.remove(); }, true);

function videoBlock(url, name) {
  const id = ytId(url);
  const search = `https://www.youtube.com/results?search_query=${encodeURIComponent(name + ' exercise technique')}`;
  let h = '';
  if (id) {
    h += `<iframe src="https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1" title="${esc(name)}" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe>`;
    h += `<a href="https://www.youtube.com/watch?v=${id}" target="_blank" rel="noopener">Otwórz w YouTube ↗</a>`;
  } else if (url) h += '<p class="muted sm">To nie wygląda na link do YouTube.</p>';
  return h + `<a href="${search}" target="_blank" rel="noopener">🔎 Znajdź film na YouTube ↗</a>`;
}
function playVideo(url, name) { modal(`<h2>${esc(name)}</h2><div class="vid">${videoBlock(url, name)}</div>`); }

// ====== Biblioteka ćwiczeń ======
function filtered() {
  const q = ui.q.trim().toLowerCase();
  return EX.filter((e) =>
    (!ui.muscle || (e.primaryMuscles || []).includes(ui.muscle)) &&
    (!ui.equip || e.equipment === ui.equip) &&
    (ui.src !== 'mine' || e.custom) &&
    (!q || (e.name + ' ' + (e.primaryMuscles || []).map((m) => m + ' ' + tm(m)).join(' ')).toLowerCase().includes(q)));
}
function exRow(e, mode) {
  const pick = mode === 'pick';
  return `<div class="ex" data-act="${pick ? 'pickEx' : 'exInfo'}" data-ex="${esc(e.id)}">
    ${thumb(e)}
    <div class="mt"><b>${esc(e.name)}</b><small>${esc((e.primaryMuscles || []).map(tm).join(', ') || '—')} · ${esc(te(e.equipment))}${e.custom ? ' · <span class="badge acc">własne</span>' : ''}</small></div>
    ${VIDEOS[e.id] ? '<span class="yt">▶</span>' : ''}
    ${pick ? `<button class="ghost sm" data-act="exInfo" data-ex="${esc(e.id)}" data-noadd="1" aria-label="Szczegóły">ⓘ</button>` : ''}
  </div>`;
}
function libResults(mode) {
  const all = filtered(), part = all.slice(0, ui.limit);
  return `<p class="muted sm">${all.length} ćwiczeń</p>` + part.map((e) => exRow(e, mode)).join('') +
    (all.length > part.length ? '<button class="btn sec" data-act="more">Pokaż więcej</button>' : '') +
    (!all.length ? '<p class="muted">Brak wyników. Możesz dodać własne ćwiczenie.</p>' : '');
}
function libControls() {
  const mus = [...new Set(EX.flatMap((e) => e.primaryMuscles || []))].sort();
  const eq = [...new Set(EX.map((e) => e.equipment).filter(Boolean))].sort();
  return `<input class="search" type="search" placeholder="Szukaj (np. squat, bench, biceps)…" value="${esc(ui.q)}" data-inp="libq">
    <div class="filters">
      <select data-chg="libmuscle"><option value="">Partia: wszystkie</option>${mus.map((m) => `<option value="${esc(m)}" ${ui.muscle === m ? 'selected' : ''}>${esc(tm(m))}</option>`).join('')}</select>
      <select data-chg="libequip"><option value="">Sprzęt: wszystkie</option>${eq.map((m) => `<option value="${esc(m)}" ${ui.equip === m ? 'selected' : ''}>${esc(te(m))}</option>`).join('')}</select>
      <select data-chg="libsrc" style="grid-column:1/-1"><option value="">Źródło: cała biblioteka</option><option value="mine" ${ui.src === 'mine' ? 'selected' : ''}>Tylko własne ćwiczenia</option></select>
    </div>`;
}
function refreshLib() { document.querySelectorAll('.libres').forEach((el) => { el.innerHTML = libResults(el.dataset.mode); }); }
function resetFilters() { ui.q = ''; ui.muscle = ''; ui.equip = ''; ui.src = ''; ui.limit = 40; }
function openPicker(cb) {
  pickCb = cb; resetFilters();
  modal(`<h2>Wybierz ćwiczenie</h2>${libControls()}<button class="btn sec" data-act="newCustom">+ Własne ćwiczenie</button><div class="libres" data-mode="pick">${libResults('pick')}</div>`, 'tall');
}

function showEx(id, noAdd) {
  const e = EXMAP.get(id);
  if (!e) { toast('Tego ćwiczenia nie ma już w bibliotece'); return; }
  const chips = [
    ...(e.primaryMuscles || []).map((m) => `<span class="chip acc">${esc(tm(m))}</span>`),
    ...(e.secondaryMuscles || []).map((m) => `<span class="chip">${esc(tm(m))}</span>`),
    e.equipment ? `<span class="chip">${esc(te(e.equipment))}</span>` : '',
  ].join('');
  const steps = (e.instructions || []).length ? `<h3>Opis (EN)</h3><ol class="steps">${e.instructions.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : '';
  const canDelete = e.custom && (e.ownerId === me.id || me.role === 'admin');
  modal(`<h2>${esc(e.name)}</h2>${exMedia(e)}
    <div class="tags">${chips}</div>${steps}
    <h3>Film z YouTube${me.role === 'client' ? '' : ' (widoczny dla Twoich podopiecznych)'}</h3>
    <input type="url" inputmode="url" placeholder="Wklej link do filmu z YouTube" value="${esc(VIDEOS[id] || '')}" data-chg="exVideo" data-ex="${esc(id)}">
    <div class="vid">${videoBlock(VIDEOS[id], e.name)}</div>
    <h3>Domyślne ustawienia</h3>
    <p class="muted sm">Wstawiane, gdy dodasz to ćwiczenie do planu. W planie każdego podopiecznego możesz je potem zmienić, bez wpływu na inne plany.</p>
    ${defaultsForm(id)}
    ${noAdd ? '' : `<button class="btn" data-act="addToPlan" data-ex="${esc(id)}">+ Dodaj do planu</button>`}
    ${canDelete ? `<button class="btn sec" data-act="editCustom" data-ex="${esc(id)}">✏️ Edytuj ćwiczenie</button><button class="ghost danger" data-act="delCustom" data-ex="${esc(id)}">Usuń własne ćwiczenie</button>` : `<button class="btn sec" data-act="cloneEx" data-ex="${esc(id)}">📝 Utwórz własną kopię do edycji</button>`}`, 'tall');
}

function defaultsForm(id) {
  const d = DEFAULTS[id] || { sets: 3, reps: '10', weight: 0, rest: 90, note: '', mode: (EXMAP.get(id) || {}).mode || 'reps' };
  if (!d.mode) d.mode = (EXMAP.get(id) || {}).mode || 'reps';
  return `<div class="dflt" data-ex="${esc(id)}">
    ${modeSel('dMode_' + id.replace(/\W/g, ''), d.mode, 'data-d="mode"')}
    <div class="row2"><div><label>Serie</label><input data-d="sets" inputmode="numeric" value="${esc(d.sets)}"></div><div><label>Powtórzenia lub czas (s)</label><input data-d="reps" value="${esc(d.reps)}"></div></div>
    <div class="row2"><div><label>Ciężar (kg)</label><input data-d="weight" inputmode="decimal" value="${esc(d.weight)}"></div><div><label>Przerwa (s)</label><input data-d="rest" inputmode="numeric" value="${esc(d.rest)}"></div></div>
    <label>Uwagi (domyślnie widoczne dla podopiecznego)</label><textarea data-d="note" maxlength="500">${esc(d.note)}</textarea>
    <div class="row2"><button class="btn sec" data-act="saveDefaults" data-ex="${esc(id)}">💾 Zapisz domyślne</button>${DEFAULTS[id] ? `<button class="btn sec" data-act="clearDefaults" data-ex="${esc(id)}">Wyczyść</button>` : ''}</div></div>`;
}
const readDefaults = (box) => Object.fromEntries([...box.querySelectorAll('[data-d]')].map((i) => [i.dataset.d, i.value]));

// mode: 'new' | 'edit' (ex = własne ćwiczenie) | 'clone' (ex = ćwiczenie z bazy, powstaje własna kopia)
function customForm(ex, mode = 'new') {
  const e = ex || {};
  customCtx = { id: mode === 'edit' ? e.id : null, images: mode === 'new' ? [] : (e.images || []) };
  const urlImg = customCtx.images.find((i) => /^https?:/.test(i)) || '';
  const title = mode === 'edit' ? 'Edytuj ćwiczenie' : mode === 'clone' ? 'Własna kopia ćwiczenia' : 'Własne ćwiczenie';
  modal(`<h2>${title}</h2>${mode === 'clone' ? '<p class="muted sm">Możesz zmienić nazwę, opis (np. na polski) i partię. Zdjęcia zostają z oryginału.</p>' : ''}
    <label>Nazwa</label><input id="cName" maxlength="120" placeholder="np. Przysiad bułgarski" value="${esc(mode === 'clone' ? e.name + ' (moje)' : e.name || '')}">
    ${modeSel('cMode', e.mode)}
    <label>Partia mięśniowa</label><select id="cMuscle">${Object.keys(PL_MUSCLE).map((m) => `<option value="${m}" ${(e.primaryMuscles || [])[0] === m ? 'selected' : ''}>${esc(tm(m))}</option>`).join('')}</select>
    <label>Sprzęt</label><select id="cEquip"><option value="">—</option>${Object.keys(PL_EQUIP).map((m) => `<option value="${m}" ${e.equipment === m ? 'selected' : ''}>${esc(te(m))}</option>`).join('')}</select>
    <label>Opis / wskazówki (każda linijka to krok)</label><textarea id="cInstr">${esc((e.instructions || []).join('\n'))}</textarea>
    <label>Link do zdjęcia (opcjonalnie${customCtx.images.length && !urlImg ? ', puste = zdjęcia z oryginału' : ''})</label><input id="cImg" type="url" inputmode="url" value="${esc(urlImg)}">
    ${mode === 'edit' ? '' : `<label>Film z YouTube (opcjonalnie)</label><input id="cVid" type="url" inputmode="url" value="${esc(mode === 'clone' ? VIDEOS[e.id] || '' : '')}">`}
    <button class="btn" data-act="saveCustom">Zapisz ćwiczenie</button>`, 'tall');
}

// ====== Nawigacja i router ======
const NAV = {
  client: [['plans', '📋', 'Plany'], ['lib', '🔎', 'Ćwiczenia'], ['workout', '🏋️', 'Trening'], ['history', '📈', 'Historia'], ['profile', '👤', 'Konto']],
  trainer: [['clients', '👥', 'Podopieczni'], ['plans', '📋', 'Szablony'], ['lib', '🔎', 'Ćwiczenia'], ['profile', '👤', 'Konto']],
  admin: [['users', '👥', 'Użytkownicy'], ['plans', '📋', 'Szablony'], ['lib', '🔎', 'Ćwiczenia'], ['profile', '👤', 'Konto']],
};
const ALLOWED = {
  client: ['plans', 'plan', 'lib', 'workout', 'history', 'profile'],
  trainer: ['clients', 'client', 'stats', 'plans', 'plan', 'lib', 'profile'],
  admin: ['users', 'client', 'stats', 'plans', 'plan', 'lib', 'profile'],
};
const defaultRoute = () => (me.role === 'client' ? 'plans' : me.role === 'trainer' ? 'clients' : 'users');
function parseHash() {
  const [name, ...args] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  return { name: name || '', args };
}
function navigate(target) {
  if (location.hash === target) render(); else location.hash = target;
}
function renderNav(name) {
  const nav = $('#nav'), items = NAV[me.role];
  nav.style.setProperty('--cols', items.length);
  const group = name === 'plan' ? 'plans' : (name === 'client' || name === 'stats') ? (me.role === 'admin' ? 'users' : 'clients') : name;
  nav.innerHTML = items.map(([id, ic, label]) => `<button data-go="#/${id}" class="${id === group ? 'on' : ''}"><span>${ic}</span>${label}</button>`).join('');
  nav.hidden = false;
}

let renderTok = 0, lastKey = '';
async function render() {
  if (!me) { showLogin(); return; }
  if (me.mustChange) { showForce(); return; }
  await flushPlan();
  let { name, args } = parseHash();
  if (!ALLOWED[me.role].includes(name)) {
    if (name === 'users' && me.role === 'trainer') name = 'clients';
    else { navigate('#/' + defaultRoute()); return; }
  }
  const key = name + '/' + args.join('/');
  const tok = ++renderTok, app = $('#app');
  renderNav(name);
  if (key !== lastKey) { app.innerHTML = '<p class="muted center pad">Ładowanie…</p>'; scrollTo(0, 0); }
  lastKey = key;
  let html;
  try { html = await PAGES[name](...args); } catch (e) {
    if (tok !== renderTok || !me) return;
    html = `<div class="card"><b>Nie udało się wczytać strony</b><p class="muted">${esc(e.message)}</p><button class="btn sec" data-act="reload">Spróbuj ponownie</button></div>`;
  }
  if (tok !== renderTok) return;
  app.innerHTML = html;
  if (name === 'workout' && WK) keepAwake(); else releaseAwake();
}
window.addEventListener('hashchange', render);

// ====== Logowanie ======
function showLogin(msg = '') {
  $('#nav').hidden = true;
  $('#app').innerHTML = `<div class="login"><div class="logo">🏋️</div><h1>Plan treningowy</h1><p class="muted">Zaloguj się na swoje konto</p>
    <form data-form="login"><label>Login</label><input name="username" autocomplete="username" autocapitalize="none" autocorrect="off" required>
    <label>Hasło</label><input name="password" type="password" autocomplete="current-password" required>
    <div class="err" id="formErr">${esc(msg)}</div><button class="btn" type="submit">Zaloguj</button></form></div>`;
}
function showForce() {
  $('#nav').hidden = true;
  $('#app').innerHTML = `<div class="login"><div class="logo">🔐</div><h1>Ustaw nowe hasło</h1><p class="muted">Cześć ${esc(me.name)}! Zanim zaczniesz, ustaw własne hasło (min. 8 znaków).</p>
    <form data-form="password" data-force="1"><label>Hasło tymczasowe (od trenera)</label><input name="old" type="password" autocomplete="current-password" required>
    <label>Nowe hasło</label><input name="new1" type="password" autocomplete="new-password" minlength="8" required>
    <label>Powtórz nowe hasło</label><input name="new2" type="password" autocomplete="new-password" minlength="8" required>
    <div class="err" id="formErr"></div><button class="btn" type="submit">Zapisz i wejdź</button></form>
    <button class="ghost" data-act="logout">Wyloguj</button></div>`;
}
async function enter() {
  if (me.mustChange) { showForce(); return; }
  const [ex, cu, vi, df] = await Promise.all([api('GET', '/api/exercises'), api('GET', '/api/custom'), api('GET', '/api/videos'), api('GET', '/api/defaults')]);
  EXSOURCE = ex.source; EXBASE = ex.exercises; CUSTOM = cu.exercises; VIDEOS = vi.videos; DEFAULTS = df.defaults; rebuildEx();
  WK = loadWK();
  const { name } = parseHash();
  if (!ALLOWED[me.role].includes(name)) navigate('#/' + (WK ? 'workout' : defaultRoute())); else render();
}

// ====== Strony ======
const PAGES = {};

function planCard(p, showClient) {
  return `<div class="card tap" data-go="#/plan/${p.id}"><div class="row between"><b>${esc(p.name)}</b><span class="chev">›</span></div>
    <small>${p.days.length} dni · ${sumItems(p.days)} ćwiczeń${showClient && p.clientName ? ' · ' + esc(p.clientName) : ''}</small></div>`;
}

PAGES.plans = async () => {
  if (me.role === 'client') {
    const [{ plans }, msg] = await Promise.all([api('GET', '/api/plans'), api('GET', '/api/message').catch(() => ({ text: '' }))]);
    const theirs = plans.filter((p) => p.ownerId !== me.id), mine = plans.filter((p) => p.ownerId === me.id);
    return `<h1>Plany</h1>
      ${msg.text ? `<div class="card coach"><b>💬 Wiadomość od trenera${msg.from ? ' · ' + esc(msg.from) : ''}</b><div class="infotxt">${linkify(msg.text)}</div><small class="muted">${fmtDate(msg.at)}</small></div>` : ''}
      ${theirs.length ? `<h3>Od trenera${theirs[0].ownerName ? ' · ' + esc(theirs[0].ownerName) : ''}</h3>${theirs.map((p) => planCard(p)).join('')}` : ''}
      ${!plans.length ? '<p class="muted">Nie masz jeszcze żadnego planu. Plan przypisze Ci trener, możesz też stworzyć własny.</p>' : ''}
      ${mine.length ? `<h3>Moje plany</h3>${mine.map((p) => planCard(p)).join('')}` : ''}
      <button class="btn sec" data-act="newPlan">+ Nowy własny plan</button>`;
  }
  const { plans } = await api('GET', '/api/plans?client=templates');
  return `<h1>Szablony planów</h1>
    <p class="muted">Szablon kopiujesz podopiecznemu przyciskiem „Przypisz” w planie lub w karcie podopiecznego.</p>
    ${plans.map((p) => planCard(p)).join('') || '<p class="muted">Brak szablonów.</p>'}
    <button class="btn" data-act="newPlan">+ Nowy szablon</button>`;
};

// --- edytor / podgląd planu ---
PAGES.plan = async (id) => {
  PLAN = (await api('GET', '/api/plans/' + id)).plan;
  return viewPlan();
};
function itemMeta(it) {
  return [it.mode === 'time' ? `${it.sets} × ${fmtT(toSecs(it.reps))}` : `${it.sets} × ${esc(it.reps)}`, it.weight ? `${esc(it.weight)} kg` : '', it.rest ? `${esc(it.rest)} s przerwy` : ''].filter(Boolean).join(' · ');
}
function itemRow(d, it, i, n, edit) {
  const ex = EXMAP.get(it.exId), has = !!videoOf(it.exId, it.video);
  return `<div class="item">
    <div class="row" style="flex:1;min-width:0;gap:10px;cursor:pointer" data-act="itemInfo" data-ex="${esc(it.exId)}">${thumb(ex)}
      <div class="mt"><b>${esc(it.name)}</b><small>${itemMeta(it)}</small>${it.note ? `<small class="note">💬 ${esc(it.note)}</small>` : ''}</div></div>
    <div class="item-btns">
      <button data-act="playItem" data-day="${d.id}" data-item="${it.id}" aria-label="Film">${has ? '▶️' : '🔎'}</button>
      ${edit ? `<button data-act="editItem" data-day="${d.id}" data-item="${it.id}" aria-label="Edytuj">✏️</button>
        ${i > 0 ? `<button data-act="itemUp" data-day="${d.id}" data-item="${it.id}" aria-label="W górę">↑</button>` : ''}
        ${i < n - 1 ? `<button data-act="itemDown" data-day="${d.id}" data-item="${it.id}" aria-label="W dół">↓</button>` : ''}
        <button data-act="delItem" data-day="${d.id}" data-item="${it.id}" aria-label="Usuń">✕</button>` : ''}
    </div></div>`;
}
function dayCard(d, edit, mine) {
  return `<section class="card">
    <div class="row between">${edit ? `<input class="day-in" data-chg="dayName" data-day="${d.id}" value="${esc(d.name)}" maxlength="60" aria-label="Nazwa dnia">` : `<h2>${esc(d.name)}</h2>`}
      ${edit ? `<button class="ghost danger sm" data-act="delDay" data-day="${d.id}" aria-label="Usuń dzień">🗑</button>` : ''}</div>
    ${d.items.length ? d.items.map((it, i) => itemRow(d, it, i, d.items.length, edit)).join('') : '<p class="muted sm">Brak ćwiczeń w tym dniu.</p>'}
    <div class="row2">${edit ? `<button class="btn sec" data-act="addEx" data-day="${d.id}">+ Ćwiczenie</button>` : ''}
      ${mine && d.items.length ? `<button class="btn" data-act="startDay" data-day="${d.id}">▶ Start</button>` : ''}</div>
  </section>`;
}
function viewPlan() {
  const p = PLAN, edit = p.canEdit, mine = p.clientId === me.id;
  const sub = !p.clientId ? 'Szablon' : p.clientId === me.id ? (p.ownerId === me.id ? 'Mój plan' : `Plan od: ${esc(p.ownerName)}`) : `Plan dla: ${esc(p.clientName)}`;
  return `<div class="top"><button class="ghost" data-act="back">‹ Wstecz</button>${edit ? '<button class="ghost" data-act="planMenu" aria-label="Menu">⋯ Więcej</button>' : ''}</div>
    ${edit ? `<input class="title-in" data-chg="planName" value="${esc(p.name)}" maxlength="80" aria-label="Nazwa planu">` : `<h1>${esc(p.name)}</h1>`}
    <p class="muted">${sub}</p>
    ${edit ? `<label>${me.role === 'client' ? 'Opis planu / notatki' : 'Zalecenia i uwagi trenera (widoczne dla podopiecznego)'}</label><textarea data-chg="planInfo" maxlength="4000" style="min-height:110px" placeholder="Cel, harmonogram, zalecenia ogólne i indywidualne…">${esc(p.data.info || '')}</textarea>` : (p.data.info ? `<div class="card info"><b>📌 Zalecenia trenera</b><div class="infotxt">${linkify(p.data.info)}</div></div>` : '')}
    ${p.data.days.map((d) => dayCard(d, edit, mine)).join('')}
    ${edit ? '<button class="btn sec" data-act="addDay">+ Dodaj dzień treningowy</button>' : ''}`;
}
const rerenderPlan = () => { $('#app').innerHTML = viewPlan(); };
let planT = null;
function savePlan() { clearTimeout(planT); planT = setTimeout(flushPlan, 500); }
async function flushPlan() {
  if (!planT || !PLAN) return;
  clearTimeout(planT); planT = null;
  try { await api('PUT', '/api/plans/' + PLAN.id, { name: PLAN.name, data: PLAN.data }); } catch (e) { toast('Nie zapisano planu: ' + e.message); }
}
window.addEventListener('pagehide', () => {
  if (planT && PLAN) {
    clearTimeout(planT); planT = null;
    fetch('/api/plans/' + PLAN.id, { method: 'PUT', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: PLAN.name, data: PLAN.data }) });
  }
});
const mkItem = (e) => { const d = DEFAULTS[e.id] || {}, mode = d.mode || e.mode || 'reps'; return { id: rid(), exId: e.id, name: e.name, sets: d.sets || 3, reps: d.reps || (mode === 'time' ? '30' : '10'), weight: d.weight || 0, rest: d.rest ?? 90, note: d.note || '', video: '', mode }; };
const findItem = (el) => {
  const d = PLAN.data.days.find((x) => x.id === el.dataset.day);
  return { d, i: d.items.findIndex((x) => x.id === el.dataset.item) };
};

// --- biblioteka ---
PAGES.lib = async () => {
  const note = EXSOURCE === 'fallback'
    ? '<p class="muted sm">⚠️ Pełna baza ćwiczeń (800+ pozycji ze zdjęciami) nie została jeszcze pobrana przez serwer. Na razie widać krótką listę awaryjną.</p>'
    : '<p class="muted sm">Baza: open source <i>free-exercise-db</i> (nazwy i opisy po angielsku).</p>';
  resetFilters();
  return `<h1>Ćwiczenia</h1>${libControls()}${note}<button class="btn sec" data-act="newCustom">+ Własne ćwiczenie</button>
    <div class="libres" data-mode="lib">${libResults('lib')}</div>`;
};

// --- użytkownicy ---
function userCard(u) {
  return `<div class="card tap user" data-go="#/client/${u.id}">${avatar(u)}
    <div class="mt"><b>${esc(u.name)}${u.role !== 'client' ? `<span class="badge acc">${ROLE_PL[u.role]}</span>` : ''}${u.active ? '' : '<span class="badge warn">nieaktywny</span>'}</b>
    <small>@${esc(u.username)}${u.trainerName ? ' · trener: ' + esc(u.trainerName) : ''}</small>
    ${u.role === 'client' ? `<small>${ago(u.lastWorkout)}</small>` : ''}</div><span class="chev">›</span></div>`;
}
function userList() {
  const q = ui.usersQ.trim().toLowerCase();
  const list = USERS.filter((u) => !q || (u.name + ' ' + u.username).toLowerCase().includes(q));
  if (!list.length) return '<p class="muted">Brak wyników.</p>';
  if (me.role !== 'admin') return list.map(userCard).join('');
  const staff = list.filter((u) => u.role !== 'client'), clients = list.filter((u) => u.role === 'client');
  return (staff.length ? `<h3>Trenerzy i administratorzy (${staff.length})</h3>${staff.map(userCard).join('')}` : '') +
    (clients.length ? `<h3>Podopieczni (${clients.length})</h3>${clients.map(userCard).join('')}` : '');
}
async function pageUsers() {
  USERS = (await api('GET', '/api/users')).users;
  const admin = me.role === 'admin';
  return `<h1>${admin ? 'Użytkownicy' : 'Podopieczni'}</h1>
    <input class="search" type="search" placeholder="Szukaj po imieniu lub loginie…" value="${esc(ui.usersQ)}" data-inp="usersQ">
    <div class="row2">${admin ? '<button class="btn sec" data-act="addUser" data-role="trainer">+ Trener</button>' : ''}<button class="btn" data-act="addUser" data-role="client">+ Podopieczny</button></div>
    <div id="userlist">${userList()}</div>`;
}
PAGES.clients = pageUsers;
PAGES.users = pageUsers;

const FEELS = ['😣', '😕', '😐', '🙂', '💪'];
const extras = (h) => `${(h.records || []).length ? `<div class="pr">🏆 Rekord: ${h.records.map((r) => `${esc(r.name)} ${r.mode === 'time' ? fmtT(r.secs) : `${r.kg} kg × ${esc(r.reps)}`}`).join(' · ')}</div>` : ''}${h.feel || h.comment ? `<div class="cm">${h.feel ? FEELS[h.feel - 1] + ' ' : ''}${esc(h.comment || '')}</div>` : ''}`;
const toSecs = (v) => { const t = String(v).toLowerCase().replace(',', '.'), m = t.match(/\d+(\.\d+)?/); return m ? Math.round(/min/.test(t) ? m[0] * 60 : +m[0]) : 0; };
const fmtT = (sec) => { sec = Math.round(sec); return sec >= 60 ? (sec % 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} min` : `${sec / 60} min`) : `${sec} s`; };
const modeSel = (id, val, attr) => `<label>Rodzaj ćwiczenia</label><select ${attr || ''} id="${id}"><option value="reps" ${val !== 'time' ? 'selected' : ''}>Na powtórzenia</option><option value="time" ${val === 'time' ? 'selected' : ''}>Na czas (np. deska) – wpisuj sekundy</option></select>`;
function histCard(h, del) {
  return `<div class="card hist"><div class="row between"><div><b>${esc(h.dayName || 'Trening')} · ${esc(h.planName || '')}</b><small>${fmtDate(h.date)}${h.minutes ? ` · ${h.minutes} min` : ''}</small></div>
    ${del ? `<button class="ghost danger sm" data-act="delHist" data-h="${h.id}" aria-label="Usuń">🗑</button>` : ''}</div>
    ${extras(h)}
    ${h.entries.map((en) => `<div class="line"><span>${esc(en.name)}</span>: ${en.sets.map((s) => (en.mode === 'time' ? fmtT(toSecs(s.reps)) : `${esc(s.reps)}×${esc(s.weight)}kg`)).join(', ')}</div>`).join('')}</div>`;
}

PAGES.client = async (id) => {
  const { user } = await api('GET', '/api/users/' + id);
  const isClient = user.role === 'client';
  let plans = [], works = [], team = [];
  if (isClient) {
    [plans, works] = await Promise.all([api('GET', '/api/plans?client=' + id).then((r) => r.plans), api('GET', '/api/workouts?user=' + id + '&limit=20').then((r) => r.workouts)]);
  } else if (me.role === 'admin') team = (await api('GET', '/api/users')).users.filter((u) => u.trainerId === user.id);
  const self = user.id === me.id;
  return `<div class="top"><button class="ghost" data-act="back">‹ Wstecz</button></div>
    <div class="user" style="margin:6px 0 10px">${avatar(user, 'lg')}<div class="mt"><h1 style="margin:0">${esc(user.name)}</h1>
      <small>@${esc(user.username)} · ${ROLE_PL[user.role]}${user.trainerName ? ' · trener: ' + esc(user.trainerName) : ''}</small>
      <small>${user.active ? '' : '<span class="badge warn">konto nieaktywne</span> '}${user.mustChange ? '<span class="badge">czeka na pierwsze logowanie</span>' : ''}</small></div></div>
    ${self ? '' : `<div class="row2"><button class="btn sec" data-act="resetPw" data-id="${user.id}">🔑 Reset hasła</button>
      <button class="btn sec" data-act="toggleActive" data-id="${user.id}" data-active="${user.active ? 0 : 1}">${user.active ? '⛔ Dezaktywuj' : '✅ Aktywuj'}</button></div>
      ${isClient && me.role === 'admin' ? `<button class="btn sec" data-act="changeTrainer" data-id="${user.id}">🔁 Zmień trenera</button>` : ''}`}
    ${isClient ? `<h3>Wiadomość dla podopiecznego</h3><div class="card"><textarea id="coachTxt" maxlength="1000" placeholder="np. W tym tygodniu zwiększ ciężar w wykroku o 2 kg…">${esc(user.coachMsg || '')}</textarea>
      <button class="btn" data-act="sendMsg" data-id="${user.id}">Zapisz wiadomość</button><small class="muted">Podopieczny zobaczy ją na ekranie „Plany”. Pusta wiadomość ją usuwa.</small></div>
      <h3>Plany treningowe</h3>${plans.map((p) => planCard(p)).join('') || '<p class="muted">Brak planów.</p>'}
      <div class="row2"><button class="btn" data-act="newPlan" data-client="${user.id}">+ Nowy plan</button>
      <button class="btn sec" data-act="assignTemplate" data-client="${user.id}">Z szablonu…</button></div>
      <button class="btn sec" data-go="#/stats/${user.id}">📅 Kalendarz i statystyki</button>
      <h3>Ostatnie treningi</h3>${works.map((w) => histCard(w, false)).join('') || '<p class="muted">Brak zapisanych treningów.</p>'}` : ''}
    ${!isClient && me.role === 'admin' ? `<h3>Podopieczni tego trenera (${team.length})</h3>${team.map(userCard).join('') || '<p class="muted">Brak.</p>'}
      <button class="btn" data-act="addUser" data-role="client" data-trainer="${user.id}">+ Podopieczny dla tego trenera</button>` : ''}`;
};

// --- trening (podopieczny) ---
const wkKey = () => 'wk_' + me.id;
function loadWK() { try { return JSON.parse(localStorage.getItem(wkKey()) || 'null'); } catch { return null; } }
function saveWK() { if (WK) localStorage.setItem(wkKey(), JSON.stringify(WK)); else localStorage.removeItem(wkKey()); }

PAGES.workout = async () => {
  if (WK) return viewRunner();
  const { plans } = await api('GET', '/api/plans');
  const blocks = plans.filter((p) => p.days.some((d) => d.count)).map((p) => `<h3>${esc(p.name)}</h3>${p.days.filter((d) => d.count).map((d) =>
    `<button class="btn sec" data-act="startFromList" data-plan="${p.id}" data-day="${d.id}">▶ ${esc(d.name)} <small>(${d.count} ćwiczeń)</small></button>`).join('')}`);
  return `<h1>Trening</h1>${blocks.length ? '<p class="muted">Wybierz dzień treningowy, który zaczynasz:</p>' + blocks.join('') : '<p class="muted">Najpierw potrzebujesz planu z ćwiczeniami. Zajrzyj do zakładki „Plany”.</p>'}`;
};
async function beginWorkout(plan, day) {
  if (WK && !confirm('Masz trwający trening. Zastąpić go nowym?')) return;
  const last = {};
  try {
    for (const w of (await api('GET', '/api/workouts?limit=15')).workouts) for (const en of w.entries) if (!(en.exId in last) && en.sets.length) last[en.exId] = en.sets[en.sets.length - 1].weight;
  } catch { /* ostatnie ciężary są tylko podpowiedzią */ }
  WK = {
    planId: plan.id, planName: plan.name, dayName: day.name, started: Date.now(), cur: 0, info: plan.data.info || '',
    entries: day.items.map((it) => ({
      exId: it.exId, name: it.name, video: it.video || '', rest: it.rest || 0, note: it.note || '', mode: it.mode === 'time' ? 'time' : 'reps', target: it.mode === 'time' ? `${it.sets} × ${fmtT(toSecs(it.reps))}` : `${it.sets} × ${it.reps}`,
      sets: Array.from({ length: it.sets }, () => ({ reps: it.mode === 'time' ? String(toSecs(it.reps) || 30) : it.reps, weight: it.mode === 'time' ? 0 : last[it.exId] ?? it.weight, done: false })),
    })),
  };
  saveWK(); navigate('#/workout');
}
const wkTotals = () => {
  let t = 0, d = 0;
  WK.entries.forEach((en) => en.sets.forEach((s) => { t++; if (s.done) d++; }));
  return { t, d };
};
const wkSub = () => {
  const en = WK.entries[WK.cur];
  return `Ćwiczenie ${WK.cur + 1} z ${WK.entries.length} · serie ${en.sets.filter((x) => x.done).length}/${en.sets.length} · ${esc(WK.dayName)}`;
};
function viewRunner() {
  const en = WK.entries[WK.cur], ex = EXMAP.get(en.exId), { t, d } = wkTotals();
  const vid = videoOf(en.exId, en.video), id = ytId(vid), last = WK.cur === WK.entries.length - 1;
  return `<div class="rhead"><div class="rtop"><b>${esc(en.name)}</b><div class="timer" id="wkTimer">00:00</div><button class="ghost" data-act="sndModal" aria-label="Ustawienia dźwięku i ekranu">⚙️</button></div>
      <div class="rsub" id="wkSub">${wkSub()}</div>
      <div class="progress"><i style="width:${t ? Math.round((d / t) * 100) : 0}%"></i></div></div>
    <div class="chips">${WK.entries.map((e, i) => `<button class="cp ${i === WK.cur ? 'on' : ''} ${e.sets.every((s) => s.done) ? 'ok' : ''}" data-act="goEx" data-e="${i}">${i + 1}</button>`).join('')}</div>
    ${WK.info ? `<details class="card info"><summary>📌 Zalecenia trenera</summary><div class="infotxt">${linkify(WK.info)}</div></details>` : ''}
    <section class="card hero">
      ${exMedia(ex)}
      <h2>${esc(en.name)}</h2>${en.target ? `<p class="muted">Cel: <b>${esc(en.target)}</b></p>` : ''}
      ${ex ? `<div class="tags">${(ex.primaryMuscles || []).map((m) => `<span class="chip acc">${esc(tm(m))}</span>`).join('')}${ex.equipment ? `<span class="chip">${esc(te(ex.equipment))}</span>` : ''}</div>` : ''}
      ${en.note ? `<div class="callout">💬 <b>Uwagi trenera:</b> ${esc(en.note)}</div>` : ''}
      ${id ? `<button class="vthumb" data-act="playInline" data-id="${id}"><img src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt=""><span>▶</span></button>` : ''}
      <div class="vid">${id ? `<a href="https://www.youtube.com/watch?v=${id}" target="_blank" rel="noopener">Otwórz w YouTube ↗</a>` : videoBlock('', en.name)}</div>
      ${ex && (ex.instructions || []).length ? `<details class="desc"><summary>Opis ćwiczenia</summary><ol class="steps">${ex.instructions.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></details>` : ''}
      <h3>Serie</h3>
      ${en.sets.map((s, si) => en.mode === 'time' ? `<div class="set time ${s.done ? 'done' : ''}" data-e="${WK.cur}" data-s="${si}">
        <span class="n">${si + 1}</span>
        <input type="text" inputmode="numeric" value="${esc(s.reps)}" data-chg="wReps" aria-label="Czas w sekundach">
        <span class="u">s</span>
        <button class="tmr" data-act="setTimer" aria-label="Start stopera">▶</button>
        <button class="chk" data-act="toggleSet" aria-label="Gotowe">✓</button></div>` : `<div class="set ${s.done ? 'done' : ''}" data-e="${WK.cur}" data-s="${si}">
        <span class="n">${si + 1}</span>
        <input type="text" inputmode="numeric" value="${esc(s.reps)}" data-chg="wReps" aria-label="Powtórzenia">
        <span>×</span>
        <input type="text" inputmode="decimal" value="${esc(s.weight)}" data-chg="wKg" aria-label="Ciężar">
        <span class="u">kg</span>
        <button class="chk" data-act="toggleSet" aria-label="Gotowe">✓</button></div>`).join('')}
      <div class="sets-actions"><button data-act="addSet">+ seria</button><button data-act="rmSet">− seria</button></div>
    </section>
    ${last ? `<div class="card"><b>Jak poszedł trening?</b><div class="feels">${FEELS.map((f, i) => `<button class="${WK.feel === i + 1 ? 'on' : ''}" data-act="feel" data-v="${i + 1}" aria-label="Ocena ${i + 1} z 5">${f}</button>`).join('')}</div>
      <textarea id="wkComment" maxlength="500" placeholder="Komentarz dla trenera (np. ciężar za duży, coś bolało)…" style="min-height:70px">${esc(WK.comment || '')}</textarea></div>` : ''}
    <div class="pager">${WK.cur > 0 ? '<button class="btn sec" data-act="prevEx">‹ Wstecz</button>' : ''}
      ${last ? '<button class="btn" data-act="finish">✔ Zakończ trening</button>' : '<button class="btn" data-act="nextEx">Następne ćwiczenie ›</button>'}</div>
    ${last ? '' : '<button class="btn sec" data-act="finishEarly" style="margin-top:8px">💾 Zakończ teraz i zapisz</button>'}
    <button class="ghost danger" data-act="cancelWorkout" style="width:100%">Anuluj trening</button>`;
}
setInterval(() => {
  const t = $('#wkTimer');
  if (t && WK) { const s = Math.floor((Date.now() - WK.started) / 1000); t.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }
}, 1000);
// Niewygaszanie ekranu. Wake Lock działa tylko przez HTTPS; na iPhonie przez http zastępuje go niewidoczny,
// bezgłośny film (musi mieć ścieżkę dźwiękową i nie może być wyciszony ani zapętlony atrybutem loop).
let wake = null, wakeVid = null;
const awakeOn = () => { try { return localStorage.getItem('sleepOk') !== '1'; } catch { return true; } };
const inWorkout = () => !!WK && location.hash.startsWith('#/workout');
async function keepAwake() {
  if (!awakeOn() || !inWorkout()) return;
  if ('wakeLock' in navigator) {
    if (wake) return;
    try {
      const w = await navigator.wakeLock.request('screen');
      if (wake || !awakeOn() || !inWorkout()) { w.release(); return; }
      wake = w; w.addEventListener('release', () => { if (wake === w) wake = null; });
    } catch { /* np. oszczędzanie baterii */ }
    return;
  }
  if (!hasAudioSession() || $('#app iframe')) return; // bez audioSession film zatrzymałby muzykę; film z YouTube sam nie daje zgasnąć
  if (!wakeVid) {
    wakeVid = document.createElement('video');
    wakeVid.className = 'awake'; wakeVid.playsInline = true; wakeVid.setAttribute('playsinline', ''); wakeVid.setAttribute('aria-hidden', 'true'); wakeVid.src = '/awake.mp4';
    wakeVid.addEventListener('timeupdate', () => { if (wakeVid.currentTime > 50) wakeVid.currentTime = 1; });
    document.body.append(wakeVid);
  }
  if (wakeVid.paused) { setAudioSession(); wakeVid.play().catch(() => { /* ruszy przy następnym dotknięciu */ }); }
}
function releaseAwake() {
  if (wake) { wake.release(); wake = null; }
  if (wakeVid) wakeVid.pause();
}
document.addEventListener('click', () => { keepAwake(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(); });

function setDone(ei, si, v) {
  const en = WK.entries[ei], s = en.sets[si];
  s.done = v; saveWK();
  const row = document.querySelector(`.set[data-e="${ei}"][data-s="${si}"]`);
  if (row) row.classList.toggle('done', v);
  const { t, d } = wkTotals(), bar = $('.progress i');
  if (bar) bar.style.width = (t ? Math.round((d / t) * 100) : 0) + '%';
  const sub = $('#wkSub');
  if (sub) sub.innerHTML = wkSub();
  const chip = document.querySelectorAll('.cp')[ei];
  if (chip) chip.classList.toggle('ok', en.sets.every((x) => x.done));
  if (v && en.rest > 0) setTimeout(() => { if (WK) startRest(en.rest); }, 1200);
}
// dźwięk timera (WebAudio). iPhone: dźwięk odblokowuje dopiero dotknięcie, a telefon, blokada ekranu lub film
// potrafią go przerwać (stan „interrupted”), więc przy każdym dotknięciu sprawdzamy, czy nadal działa.
let actx = null, audioChk = null; // audioChk: ostatnia kontrola { at, time, ok }
const soundOn = () => { try { return localStorage.getItem('mute') !== '1'; } catch { return true; } };
const soundLoud = () => { try { return localStorage.getItem('soundLoud') === '1'; } catch { return false; } };
const soundVol = () => { try { const v = Number(localStorage.getItem('soundVol')); return v >= 10 && v <= 100 ? v : 100; } catch { return 100; } };
const hasAudioSession = () => 'audioSession' in navigator; // Safari na iPhonie
// transient: ma grać razem z muzyką, ale milknie w trybie cichym; playback: słychać też w trybie cichym, ale zatrzymuje muzykę
function setAudioSession() {
  try { if (hasAudioSession()) navigator.audioSession.type = soundOn() && soundLoud() ? 'playback' : 'transient'; } catch { /* starszy system */ }
}
function unlockAudio() {
  if (!soundOn()) return;
  try {
    const now = Date.now();
    // od ponad sekundy nie wznawia się albo „działa”, ale jego zegar stoi: tworzymy dźwięk od nowa
    if (actx && audioChk && now - audioChk.at > 1000) {
      const stuck = actx.state === 'running' ? audioChk.ok && actx.currentTime === audioChk.time : !audioChk.ok;
      if (stuck) { actx.close().catch(() => {}); actx = null; }
    }
    if (!actx) { setAudioSession(); actx = new (window.AudioContext || window.webkitAudioContext)(); audioChk = null; }
    const ok = actx.state === 'running';
    if (!ok) actx.resume().catch(() => {});
    if (!audioChk || audioChk.ok !== ok || (ok && now - audioChk.at > 1000)) audioChk = { at: now, time: actx.currentTime, ok };
  } catch { /* brak audio */ }
}
document.addEventListener('touchend', unlockAudio, { passive: true });
document.addEventListener('click', unlockAudio, true);
document.addEventListener('visibilitychange', () => { if (!document.hidden && soundOn() && actx && actx.state !== 'running') actx.resume().catch(() => {}); });
// tick = krótki, wysoki sygnał odliczania (fala prostokątna przebija się przez muzykę), end = gong ringowy razy trzy.
// Składowe uderzenia: [mnożnik 440 Hz, waga, czas zaniku w s]. Brzmienie wybrał właściciel aplikacji, więc nie zmieniaj wartości.
const BELL = [[1, 1, 1.2], [1.52, 0.6, 0.96], [2.41, 0.6, 0.84], [3.18, 0.4, 0.6], [4.35, 0.3, 0.42], [5.6, 0.15, 0.24]];
let bellFx = null; // wspólny tor gongu dla bieżącego AudioContext: suma → kompresor (+ lekki pogłos) → głośność
function bellChain(ctx) {
  if (bellFx && bellFx.ctx === ctx) return bellFx;
  const noise = (ch, sec, shape) => {
    const buf = ctx.createBuffer(ch, Math.round(sec * ctx.sampleRate), ctx.sampleRate);
    for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * shape(i / d.length); }
    return buf;
  };
  const input = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain(), rev = ctx.createConvolver(), comp = ctx.createDynamicsCompressor(), out = ctx.createGain();
  dry.gain.value = 0.9; wet.gain.value = 0.1;
  rev.buffer = noise(2, 1.8, (x) => (1 - x) ** 3);
  input.connect(dry); dry.connect(comp); input.connect(rev); rev.connect(wet); wet.connect(comp); comp.connect(out); out.connect(ctx.destination);
  bellFx = { ctx, input, out, hit: noise(1, 0.05, () => 1) };
  return bellFx;
}
function bell(ctx, t0, vol) {
  const fx = bellChain(ctx);
  fx.out.gain.value = vol * 1.3; // szczyt za kompresorem to ok. 0,72, więc przy 100% wychodzi ok. 0,94: głośno, bez przesterowania
  const env = (t, peak, len) => {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    g.connect(fx.input); return g;
  };
  for (const t of [t0, t0 + 0.24, t0 + 0.48]) {
    for (const [mul, w, len] of BELL) {
      const o = ctx.createOscillator();
      o.frequency.value = 440 * mul; o.connect(env(t, 1.1 * w / 3.05, len)); o.start(t); o.stop(t + len);
    }
    const n = ctx.createBufferSource(), f = ctx.createBiquadFilter();
    n.buffer = fx.hit; f.type = 'bandpass'; f.frequency.value = 3000; f.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    n.connect(f); f.connect(g); g.connect(fx.input); n.start(t); n.stop(t + 0.04);
  }
}
function beep(kind) {
  if (!actx || !soundOn()) return;
  const ctx = actx, asked = Date.now(), vol = (soundVol() / 100) ** 2;
  const tone = (t, len, freq) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'square'; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.005); g.gain.setValueAtTime(vol, t + len - 0.02); g.gain.linearRampToValueAtTime(0, t + len);
    o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + len + 0.02);
  };
  const play = () => {
    if (Date.now() - asked > 1500) return; // wznowione za późno, sygnał byłby mylący
    const t0 = ctx.currentTime + 0.02;
    if (kind === 'tick') tone(t0, 0.16, 2100);
    else bell(ctx, t0, vol);
  };
  if (ctx.state === 'running') play(); else ctx.resume().then(play).catch(() => {});
}
// próba: takie samo odliczanie jak w treningu (3, 2, 1, koniec)
let testT = [];
function startTest() { testT.forEach(clearTimeout); beep('tick'); testT = [setTimeout(() => beep('tick'), 1000), setTimeout(() => beep('tick'), 2000), setTimeout(() => beep('end'), 3000)]; }
const autoOn = () => { try { return localStorage.getItem('autoNext') === '1'; } catch { return false; } };
function runSet(ei, si) { // odliczanie serii na czas; po końcu seria sama się zaznacza
  const sec = toSecs(WK.entries[ei].sets[si].reps);
  if (!sec) return false;
  keepAwake();
  startRest(sec, 'Seria', () => { if (WK && WK.entries[ei] && WK.entries[ei].sets[si] && !WK.entries[ei].sets[si].done) setDone(ei, si, true); });
  return true;
}
// po przerwie: następna niezrobiona seria na ekranie, a gdy ćwiczenie jest gotowe, to w kolejnym niedokończonym
function autoNext() {
  if (!autoOn() || !WK) return false;
  const todo = (en) => en.sets.findIndex((x) => !x.done);
  let ei = WK.cur;
  while (ei < WK.entries.length && todo(WK.entries[ei]) < 0) ei++;
  const en = WK.entries[ei];
  if (!en || en.mode !== 'time' || !runSet(ei, todo(en))) return false;
  if (ei !== WK.cur) { WK.cur = ei; saveWK(); if (inWorkout() && $('.rhead')) { $('#app').innerHTML = viewRunner(); scrollTo(0, 0); } }
  return true;
}
let restT = null, hideT = null;
function startRest(sec, label = 'Przerwa', onEnd = null) {
  clearInterval(restT); clearTimeout(hideT);
  const end = Date.now() + sec * 1000, box = $('#rest'), txt = $('#restText');
  box.hidden = false;
  let lastLeft = null;
  const tick = () => {
    const left = Math.ceil((end - Date.now()) / 1000);
    if (left > 0 && left <= 3 && left !== lastLeft) beep('tick');
    lastLeft = left;
    if (left <= 0) {
      clearInterval(restT); txt.textContent = onEnd ? 'Koniec serii!' : 'Koniec przerwy – do dzieła!';
      beep('end');
      if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
      if (onEnd) { onEnd(); return; }
      if (Date.now() - end < 5000 && autoNext()) return; // po dłuższej blokadzie telefonu nie startujemy znienacka
      hideT = setTimeout(() => { box.hidden = true; }, 3500);
      return;
    }
    txt.textContent = `${label} ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  };
  tick(); restT = setInterval(tick, 250);
}


const soundBody = () => `<button class="btn sec" data-act="toggleSound">${soundOn() ? '🔔 Dźwięk stopera: włączony' : '🔕 Dźwięk stopera: wyłączony'}</button>
  ${soundOn() ? `<label>Głośność sygnałów: <b id="volLbl">${soundVol()}%</b><input type="range" min="10" max="100" step="10" value="${soundVol()}" data-inp="soundVol" data-chg="soundVol"></label>
  <button class="btn sec" data-act="testSound">▶ Sprawdź dźwięk</button>
  ${hasAudioSession() ? `<button class="btn sec" data-act="toggleLoud">${soundLoud() ? '📢 Tryb: także przy wyciszonym telefonie' : '🎵 Tryb: razem z muzyką'}</button>
  <p class="muted sm">${soundLoud() ? 'Słychać też w trybie cichym iPhone’a, ale muzyka z innej aplikacji może się zatrzymać.' : 'Nie słychać sygnału? Wyłącz tryb cichy w iPhonie (przełącznik z boku lub dzwonek w Centrum sterowania).'}</p>` : ''}` : ''}
  <button class="btn sec" data-act="toggleAuto">${autoOn() ? '⏩ Po przerwie: ćwiczenie na czas startuje samo' : '✋ Po przerwie: ćwiczenie na czas start przyciskiem ▶'}</button>
  <button class="btn sec" data-act="toggleAwake">${awakeOn() ? '☀️ Ekran podczas treningu: nie wygaszaj' : '🌙 Ekran podczas treningu: wygaszaj normalnie'}</button>`;
const soundSettings = () => `<div class="sndset">${soundBody()}</div>`;
const refreshSound = () => document.querySelectorAll('.sndset').forEach((el) => { el.innerHTML = soundBody(); });

PAGES.profile = async () => `<h1>Konto</h1>
  <div class="card user">${avatar(me, 'lg')}<div class="mt"><b>${esc(me.name)}</b><small>@${esc(me.username)} · ${ROLE_PL[me.role]}</small>${me.trainerName ? `<small>Trener: ${esc(me.trainerName)}</small>` : ''}</div></div>
  <h3>Zmiana hasła</h3>
  <form data-form="password"><label>Aktualne hasło</label><input name="old" type="password" autocomplete="current-password" required>
  <label>Nowe hasło (min. 8 znaków)</label><input name="new1" type="password" autocomplete="new-password" minlength="8" required>
  <label>Powtórz nowe hasło</label><input name="new2" type="password" autocomplete="new-password" minlength="8" required>
  <div class="err" id="formErr"></div><button class="btn sec" type="submit">Zmień hasło</button></form>
  <h3>Dźwięk i ekran podczas treningu</h3>
  <div class="card">${soundSettings()}</div>
  <button class="btn danger" data-act="logout">Wyloguj</button>`;

// ====== Akcje (kliknięcia) ======
const A = {
  closeModal,
  reload() { render(); },
  back() { if (history.length > 1) history.back(); else navigate('#/' + defaultRoute()); },
  async logout() {
    try { await api('POST', '/api/logout'); } catch { /* i tak wylogowujemy */ }
    me = null; PLAN = null; lastKey = ''; location.hash = ''; showLogin();
  },

  // plany
  async newPlan(el) {
    const clientId = el.dataset.client ? Number(el.dataset.client) : undefined;
    const { plan } = await api('POST', '/api/plans', { name: me.role === 'client' ? 'Mój plan' : clientId ? 'Nowy plan' : 'Nowy szablon', clientId });
    navigate('#/plan/' + plan.id);
  },
  addDay() { PLAN.data.days.push({ id: rid(), name: `Dzień ${PLAN.data.days.length + 1}`, items: [] }); savePlan(); rerenderPlan(); },
  delDay(el) {
    const d = PLAN.data.days.find((x) => x.id === el.dataset.day);
    if (d && confirm(`Usunąć dzień „${d.name}”?`)) { PLAN.data.days = PLAN.data.days.filter((x) => x !== d); savePlan(); rerenderPlan(); }
  },
  addEx(el) {
    const d = PLAN.data.days.find((x) => x.id === el.dataset.day);
    openPicker((id) => { const e = EXMAP.get(id); if (e) { d.items.push(mkItem(e)); savePlan(); rerenderPlan(); toast(`Dodano: ${e.name}`); } });
  },
  pickEx(el) { const cb = pickCb; closeModal(); if (cb) cb(el.dataset.ex); },
  exInfo(el) { showEx(el.dataset.ex, !!el.dataset.noadd); },
  itemInfo(el) { if (el.dataset.ex) showEx(el.dataset.ex, true); },
  more() { ui.limit += 40; refreshLib(); },
  itemUp(el) { const { d, i } = findItem(el); if (i > 0) { [d.items[i - 1], d.items[i]] = [d.items[i], d.items[i - 1]]; savePlan(); rerenderPlan(); } },
  itemDown(el) { const { d, i } = findItem(el); if (i < d.items.length - 1) { [d.items[i + 1], d.items[i]] = [d.items[i], d.items[i + 1]]; savePlan(); rerenderPlan(); } },
  delItem(el) { const { d, i } = findItem(el); if (i >= 0) { d.items.splice(i, 1); savePlan(); rerenderPlan(); } },
  playItem(el) { const { d, i } = findItem(el); const it = d.items[i]; playVideo(videoOf(it.exId, it.video), it.name); },
  editItem(el) {
    const { d, i } = findItem(el), it = d.items[i];
    const bk = modal(`<h2>${esc(it.name)}</h2>
      ${modeSel('iMode', it.mode)}
      <div class="row2"><div><label>Serie</label><input id="iSets" type="text" inputmode="numeric" value="${esc(it.sets)}"></div>
        <div><label>Powtórzenia lub czas (s)</label><input id="iReps" type="text" value="${esc(it.reps)}" placeholder="np. 8-12 albo 60"></div></div>
      <div class="row2"><div><label>Ciężar (kg)</label><input id="iWeight" type="text" inputmode="decimal" value="${esc(it.weight)}"></div>
        <div><label>Przerwa (s)</label><input id="iRest" type="text" inputmode="numeric" value="${esc(it.rest)}"></div></div>
      <label>${me.role === 'client' ? 'Notatka' : 'Uwagi dla podopiecznego (widoczne na ekranie treningu)'}</label><textarea id="iNote" maxlength="500" placeholder="np. tempo 3-1-1, wąski chwyt, plecy proste">${esc(it.note)}</textarea>
      <label>Film z YouTube do tego ćwiczenia w tym planie</label><input id="iVideo" type="url" inputmode="url" placeholder="Pusty = film domyślny ćwiczenia" value="${esc(it.video)}">
      <button class="btn" data-act="saveItem">Zapisz w tym planie</button>
      <p class="muted sm">Zmiany dotyczą tylko tego planu.</p>
      <button class="btn sec" data-act="itemToDefault">💾 Zapisz jako domyślne dla tego ćwiczenia</button>`);
    editCtx = { it, bk };
  },
  saveItem() {
    const { it, bk } = editCtx, g = (id) => $('#' + id, bk).value;
    const video = g('iVideo').trim();
    if (video && !ytId(video)) { toast('To nie wygląda na link do YouTube'); return; }
    Object.assign(it, { sets: Math.min(20, Math.max(1, Math.round(num(g('iSets'), 3)))), reps: g('iReps').trim() || (g('iMode') === 'time' ? '30' : '10'), mode: g('iMode') === 'time' ? 'time' : 'reps', weight: num(g('iWeight')), rest: Math.max(0, Math.round(num(g('iRest')))), note: g('iNote').trim(), video });
    if (it.mode === 'time') it.reps = String(toSecs(it.reps) || 30);
    savePlan(); rm(bk); rerenderPlan();
  },
  planMenu() {
    modal(`<h2>${esc(PLAN.name)}</h2>
      ${me.role !== 'client' ? '<button class="btn" data-act="copyPlan">📤 Przypisz / kopiuj do podopiecznego…</button>' : ''}
      <button class="btn danger" data-act="delPlan">🗑 Usuń plan</button>`);
  },
  async delPlan() {
    if (!confirm(`Usunąć plan „${PLAN.name}”? Tej operacji nie można cofnąć.`)) return;
    planT = null;
    try { await api('DELETE', '/api/plans/' + PLAN.id); } catch (e) { toast(e.message); return; }
    closeModal(); PLAN = null; A.back();
  },
  async copyPlan() {
    await flushPlan();
    const { users } = await api('GET', '/api/users');
    USERS = users.filter((u) => u.role === 'client' && u.active);
    closeModal();
    modal(`<h2>Kopiuj plan do…</h2><input class="search" type="search" placeholder="Szukaj podopiecznego…" data-inp="copyQ">
      <button class="btn sec" data-act="copyTo" data-client="">📄 Szablon (bez podopiecznego)</button><div id="copylist">${copyList('')}</div>`, 'tall');
  },
  async copyTo(el) {
    const clientId = el.dataset.client ? Number(el.dataset.client) : null;
    await flushPlan();
    try { await api('POST', `/api/plans/${PLAN.id}/copy`, { clientId }); } catch (e) { toast(e.message); return; }
    closeModal(); toast('Plan skopiowany');
  },
  async assignTemplate(el) {
    const { plans } = await api('GET', '/api/plans?client=templates');
    if (!plans.length) { toast('Nie masz jeszcze szablonów (zakładka „Szablony”)'); return; }
    modal(`<h2>Wybierz szablon</h2>${plans.map((p) => `<button class="btn sec" data-act="copyTpl" data-plan="${p.id}" data-client="${el.dataset.client}">${esc(p.name)} <small>(${p.days.length} dni · ${sumItems(p.days)} ćwiczeń)</small></button>`).join('')}`);
  },
  async copyTpl(el) {
    try { await api('POST', `/api/plans/${el.dataset.plan}/copy`, { clientId: Number(el.dataset.client) }); } catch (e) { toast(e.message); return; }
    closeModal(); toast('Plan przypisany'); render();
  },

  // biblioteka / dodawanie do planu
  async addToPlan(el) {
    const e = EXMAP.get(el.dataset.ex);
    const plans = me.role === 'client' ? (await api('GET', '/api/plans')).plans.filter((p) => p.canEdit) : (await api('GET', '/api/plans?client=templates')).plans;
    if (!plans.length) { toast('Najpierw utwórz plan w zakładce „Plany”'); return; }
    chooseCb = async (planId, dayId) => {
      const full = (await api('GET', '/api/plans/' + planId)).plan;
      const day = full.data.days.find((x) => x.id === dayId);
      day.items.push(mkItem(e));
      await api('PUT', '/api/plans/' + planId, { name: full.name, data: full.data });
      toast(`Dodano do: ${full.name} › ${day.name}`);
    };
    modal(`<h2>Dodaj do dnia…</h2>${plans.map((p) => p.days.map((d) => `<button class="btn sec" data-act="pickDay" data-plan="${p.id}" data-day="${d.id}">${esc(p.name)} › ${esc(d.name)}</button>`).join('')).join('')}`);
  },
  async pickDay(el) {
    const cb = chooseCb; closeModal();
    if (cb) try { await cb(Number(el.dataset.plan), el.dataset.day); } catch (e) { toast(e.message); }
  },
  newCustom() { customForm(); },
  editCustom(el) { const e = EXMAP.get(el.dataset.ex); if (e) { closeModal(); customForm(e, 'edit'); } },
  cloneEx(el) { const e = EXMAP.get(el.dataset.ex); if (e) { closeModal(); customForm(e, 'clone'); } },
  async saveCustom() {
    const bk = topModal(), g = (id) => { const f = $('#' + id, bk); return f ? f.value.trim() : ''; };
    if (!g('cName')) { toast('Podaj nazwę ćwiczenia'); return; }
    if (g('cVid') && !ytId(g('cVid'))) { toast('To nie wygląda na link do YouTube'); return; }
    const body = { name: g('cName'), mode: g('cMode'), muscle: g('cMuscle'), equipment: g('cEquip'), instructions: g('cInstr').split('\n'), images: g('cImg') ? [g('cImg')] : customCtx.images, video: g('cVid') };
    try {
      if (customCtx.id) {
        const { exercise } = await api('PUT', '/api/custom/' + encodeURIComponent(customCtx.id), body);
        CUSTOM = CUSTOM.map((c) => (c.id === exercise.id ? exercise : c));
      } else {
        const { exercise } = await api('POST', '/api/custom', body);
        CUSTOM.push(exercise); if (body.video) VIDEOS[exercise.id] = body.video;
      }
      if (!customCtx.id) { ui.q = ''; document.querySelectorAll('input.search').forEach((i) => { i.value = ''; }); }
      rebuildEx(); rm(bk); refreshLib(); toast('Zapisano ćwiczenie');
    } catch (e) { toast(e.message); }
  },
  async saveDefaults(el) {
    const id = el.dataset.ex, d = readDefaults(el.closest('.dflt'));
    const { defaults } = await api('PUT', '/api/defaults/' + encodeURIComponent(id), d);
    DEFAULTS[id] = defaults; toast('Zapisano domyślne ustawienia');
  },
  async clearDefaults(el) {
    const id = el.dataset.ex;
    await api('PUT', '/api/defaults/' + encodeURIComponent(id), { clear: true });
    delete DEFAULTS[id]; el.closest('.dflt').outerHTML = defaultsForm(id); toast('Przywrócono ustawienia fabryczne');
  },
  async itemToDefault() {
    const { it, bk } = editCtx, g = (id) => $('#' + id, bk).value;
    if (!it.exId) { toast('Brak powiązania z biblioteką'); return; }
    const d = { sets: g('iSets'), reps: g('iReps').trim() || '10', weight: g('iWeight'), rest: g('iRest'), note: g('iNote').trim(), mode: g('iMode') };
    const { defaults } = await api('PUT', '/api/defaults/' + encodeURIComponent(it.exId), d);
    DEFAULTS[it.exId] = defaults; toast('Zapisano jako domyślne dla tego ćwiczenia');
  },
  async delCustom(el) {
    if (!confirm('Usunąć to ćwiczenie? Pozycje w planach zostaną (z samą nazwą).')) return;
    try { await api('DELETE', '/api/custom/' + encodeURIComponent(el.dataset.ex)); } catch (e) { toast(e.message); return; }
    CUSTOM = CUSTOM.filter((c) => c.id !== el.dataset.ex); delete VIDEOS[el.dataset.ex]; rebuildEx(); closeModal(); refreshLib();
  },

  // użytkownicy
  async addUser(el) {
    const role = el.dataset.role;
    let trainers = [];
    if (me.role === 'admin' && role === 'client') trainers = (await api('GET', '/api/users')).users.filter((u) => ['trainer', 'admin'].includes(u.role) && u.active);
    modal(`<h2>${role === 'trainer' ? 'Nowy trener' : 'Nowy podopieczny'}</h2>
      <form data-form="addUser" data-role="${role}">
        <label>Imię i nazwisko</label><input name="name" maxlength="80" data-chg="suggestLogin" required>
        <label>Login</label><input name="username" maxlength="32" autocapitalize="none" autocorrect="off" required>
        <label>Hasło tymczasowe (min. 8 znaków)</label>
        <div class="row"><input name="password" value="${genPw()}" minlength="8" required><button type="button" class="btn sec" style="width:auto;margin:0" data-act="genPw">Losuj</button></div>
        ${trainers.length ? `<label>Trener</label><select name="trainerId">${trainers.map((t) => `<option value="${t.id}" ${String(t.id) === (el.dataset.trainer || String(me.id)) ? 'selected' : ''}>${esc(t.name)}${t.id === me.id ? ' (ja)' : ''}</option>`).join('')}</select>` : ''}
        <div class="err" id="formErr"></div><button class="btn" type="submit">Utwórz konto</button></form>`);
  },
  genPw(el) { el.closest('.row').querySelector('input').value = genPw(); },
  resetPw(el) {
    modal(`<h2>Reset hasła</h2><p class="muted">Użytkownik zostanie wylogowany i przy następnym logowaniu ustawi własne hasło.</p>
      <form data-form="resetPw" data-id="${el.dataset.id}"><label>Nowe hasło tymczasowe</label>
      <div class="row"><input name="password" value="${genPw()}" minlength="8" required><button type="button" class="btn sec" style="width:auto;margin:0" data-act="genPw">Losuj</button></div>
      <div class="err" id="formErr"></div><button class="btn" type="submit">Zmień hasło</button></form>`);
  },
  async toggleActive(el) {
    const on = el.dataset.active === '1';
    if (!on && !confirm('Dezaktywować konto? Użytkownik zostanie wylogowany i nie zaloguje się, ale jego dane zostają.')) return;
    try { await api('PATCH', '/api/users/' + el.dataset.id, { active: on }); toast(on ? 'Konto aktywne' : 'Konto dezaktywowane'); render(); } catch (e) { toast(e.message); }
  },
  async changeTrainer(el) {
    const trainers = (await api('GET', '/api/users')).users.filter((u) => ['trainer', 'admin'].includes(u.role) && u.active);
    modal(`<h2>Wybierz trenera</h2>${trainers.map((t) => `<button class="btn sec" data-act="setTrainer" data-id="${el.dataset.id}" data-trainer="${t.id}">${esc(t.name)}${t.role === 'admin' ? ' (admin)' : ''}</button>`).join('')}`);
  },
  async setTrainer(el) {
    try { await api('PATCH', '/api/users/' + el.dataset.id, { trainerId: Number(el.dataset.trainer) }); closeModal(); toast('Zmieniono trenera'); render(); } catch (e) { toast(e.message); }
  },
  copyCreds() {
    const ta = document.createElement('textarea');
    ta.value = CREDS; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
    const done = () => toast('Skopiowano do schowka');
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(CREDS).then(done, () => { document.execCommand('copy'); done(); });
    else { try { document.execCommand('copy'); done(); } catch { toast('Zaznacz tekst i skopiuj ręcznie'); } }
    ta.remove();
  },

  // trening
  async startDay(el) { await beginWorkout(PLAN, PLAN.data.days.find((x) => x.id === el.dataset.day)); },
  async startFromList(el) {
    const { plan } = await api('GET', '/api/plans/' + el.dataset.plan);
    await beginWorkout(plan, plan.data.days.find((x) => x.id === el.dataset.day));
  },
  playInline(el) {
    el.outerHTML = `<div class="vid"><iframe src="https://www.youtube-nocookie.com/embed/${esc(el.dataset.id)}?rel=0&playsinline=1&autoplay=1" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>`;
  },
  goEx(el) { WK.cur = Number(el.dataset.e); saveWK(); $('#app').innerHTML = viewRunner(); scrollTo(0, 0); },
  prevEx() { if (WK.cur > 0) { WK.cur--; saveWK(); $('#app').innerHTML = viewRunner(); scrollTo(0, 0); } },
  nextEx() { if (WK.cur < WK.entries.length - 1) { WK.cur++; saveWK(); $('#app').innerHTML = viewRunner(); scrollTo(0, 0); } },
  toggleSet(el) { const row = el.closest('.set'); setDone(+row.dataset.e, +row.dataset.s, !WK.entries[+row.dataset.e].sets[+row.dataset.s].done); },
  setTimer(el) {
    const row = el.closest('.set'), ei = +row.dataset.e, si = +row.dataset.s, s = WK.entries[ei].sets[si], sec = toSecs(s.reps);
    if (!sec) { toast('Wpisz czas w sekundach'); return; }
    runSet(ei, si);
  },
  addSet() {
    const en = WK.entries[WK.cur], last = en.sets[en.sets.length - 1] || { reps: '10', weight: 0 };
    en.sets.push({ reps: last.reps, weight: last.weight, done: false }); saveWK(); $('#app').innerHTML = viewRunner();
  },
  rmSet() { const en = WK.entries[WK.cur]; if (en.sets.length > 1) { en.sets.pop(); saveWK(); $('#app').innerHTML = viewRunner(); } },
  skipRest() { clearInterval(restT); $('#rest').hidden = true; },
  async finish() {
    const entries = WK.entries.map((en) => ({ exId: en.exId, name: en.name, mode: en.mode, sets: en.sets.filter((s) => s.done).map((s) => ({ reps: s.reps, weight: s.weight })) })).filter((en) => en.sets.length);
    if (!entries.length) {
      if (confirm('Żadna seria nie jest zaznaczona. Zakończyć bez zapisu?')) { WK = null; saveWK(); A.skipRest(); releaseAwake(); navigate('#/plans'); }
      return;
    }
    let res;
    try {
      const ta = $('#wkComment'); if (ta) WK.comment = ta.value;
      res = await api('POST', '/api/workouts', { planId: WK.planId, planName: WK.planName, dayName: WK.dayName, minutes: Math.max(1, Math.round((Date.now() - WK.started) / 60000)), entries, comment: WK.comment || '', feel: WK.feel || null });
    } catch (e) { toast('Nie zapisano treningu: ' + e.message + '. Spróbuj ponownie.'); return; }
    WK = null; saveWK(); A.skipRest(); releaseAwake();
    toast('Trening zapisany 💪'); navigate('#/history');
    if (res.records && res.records.length) modal(`<h2>🏆 Nowy rekord!</h2>${res.records.map((r) => `<div class="card"><b>${esc(r.name)}</b><br>${r.mode === 'time' ? fmtT(r.secs) : `${r.kg} kg × ${esc(r.reps)}`} <small class="muted">(poprzednio ${r.mode === 'time' ? fmtT(r.prevSecs) : `${r.prevKg} kg × ${esc(r.prevReps)}`})</small></div>`).join('')}<button class="btn" data-act="closeModal">Super!</button>`);
  },
  finishEarly() {
    const { t, d } = wkTotals();
    if (!d) { A.finish(); return; }
    if (confirm(`Zakończyć trening teraz? Zapisanych zostanie ${d} z ${t} serii (tylko te z ✓).`)) A.finish();
  },
  sndModal() { modal(`<h2>Dźwięk i ekran</h2>${soundSettings()}`); },
  toggleSound() { try { localStorage.setItem('mute', soundOn() ? '1' : '0'); } catch { /* ignore */ } setAudioSession(); unlockAudio(); beep('end'); refreshSound(); },
  toggleLoud() { try { localStorage.setItem('soundLoud', soundLoud() ? '0' : '1'); } catch { /* ignore */ } setAudioSession(); unlockAudio(); beep('end'); refreshSound(); },
  testSound() { unlockAudio(); startTest(); },
  toggleAuto() { try { localStorage.setItem('autoNext', autoOn() ? '0' : '1'); } catch { /* ignore */ } refreshSound(); },
  toggleAwake() { try { localStorage.setItem('sleepOk', awakeOn() ? '1' : '0'); } catch { /* ignore */ } if (awakeOn()) keepAwake(); else releaseAwake(); refreshSound(); },
  feel(el) { const t = $('#wkComment'); if (t) WK.comment = t.value; const v = Number(el.dataset.v); WK.feel = WK.feel === v ? 0 : v; saveWK(); $('#app').innerHTML = viewRunner(); },
  async sendMsg(el) {
    try { await api('PUT', `/api/users/${el.dataset.id}/message`, { text: $('#coachTxt').value }); toast($('#coachTxt').value.trim() ? 'Wiadomość zapisana' : 'Wiadomość usunięta'); } catch (e) { toast(e.message); }
  },
  async delMeasure(el) { if (!confirm('Usunąć ten pomiar?')) return; try { await api('DELETE', '/api/measures/' + el.dataset.id); render(); } catch (e) { toast(e.message); } },
  cancelWorkout() { if (confirm('Anulować trening? Postęp zostanie utracony.')) { WK = null; saveWK(); A.skipRest(); releaseAwake(); render(); } },
  async delHist(el) {
    if (!confirm('Usunąć ten trening z historii?')) return;
    try { await api('DELETE', '/api/workouts/' + el.dataset.h); render(); } catch (e) { toast(e.message); }
  },
};

// ====== Zmiany pól, wpisywanie, formularze ======
function copyList(q) {
  q = q.trim().toLowerCase();
  return USERS.filter((u) => !q || (u.name + ' ' + u.username).toLowerCase().includes(q)).slice(0, 80)
    .map((u) => `<button class="btn sec" data-act="copyTo" data-client="${u.id}">${esc(u.name)} <small>@${esc(u.username)}</small></button>`).join('') || '<p class="muted">Brak wyników.</p>';
}
const C = {
  soundVol() { unlockAudio(); beep('tick'); },
  planName(el) { PLAN.name = el.value.trim() || 'Plan'; savePlan(); },
  planInfo(el) { PLAN.data.info = el.value.trim(); savePlan(); },
  dayName(el) { const d = PLAN.data.days.find((x) => x.id === el.dataset.day); d.name = el.value.trim() || 'Dzień'; savePlan(); },
  libmuscle(el) { ui.muscle = el.value; ui.limit = 40; refreshLib(); },
  libequip(el) { ui.equip = el.value; ui.limit = 40; refreshLib(); },
  libsrc(el) { ui.src = el.value; ui.limit = 40; refreshLib(); },
  async exVideo(el) {
    const v = el.value.trim(), id = el.dataset.ex, e = EXMAP.get(id);
    if (v && !ytId(v)) { toast('To nie wygląda na link do YouTube'); return; }
    try { await api('PUT', '/api/videos/' + encodeURIComponent(id), { url: v }); } catch (err) { toast(err.message); return; }
    if (v) VIDEOS[id] = v; else delete VIDEOS[id];
    $('.vid', el.closest('.sheet')).innerHTML = videoBlock(v, e ? e.name : '');
    refreshLib(); toast(v ? 'Film zapisany' : 'Film usunięty');
  },
  wReps(el) { const r = el.closest('.set'); WK.entries[+r.dataset.e].sets[+r.dataset.s].reps = el.value.trim(); saveWK(); },
  wKg(el) { const r = el.closest('.set'); WK.entries[+r.dataset.e].sets[+r.dataset.s].weight = el.value.trim().replace(',', '.'); saveWK(); },
  suggestLogin(el) {
    const u = el.closest('form').elements.username;
    if (!u.value) u.value = slugName(el.value);
  },
};
const I = {
  soundVol(el) { try { localStorage.setItem('soundVol', el.value); } catch { /* ignore */ } const l = $('#volLbl', el.closest('.sndset')); if (l) l.textContent = el.value + '%'; },
  libq(el) { ui.q = el.value; ui.limit = 40; refreshLib(); },
  usersQ(el) { ui.usersQ = el.value; $('#userlist').innerHTML = userList(); },
  copyQ(el) { $('#copylist').innerHTML = copyList(el.value); },
};

function showCreds(u, pw, title) {
  CREDS = `Aplikacja treningowa\nAdres: ${location.origin}\nLogin: ${u.username}\nHasło tymczasowe: ${pw}\n(po pierwszym logowaniu ustawisz własne hasło)`;
  modal(`<h2>${esc(title)}</h2><p class="muted">Przekaż te dane osobie. Hasło widzisz tylko teraz.</p><pre class="creds">${esc(CREDS)}</pre><button class="btn" data-act="copyCreds">📋 Skopiuj dane</button>`);
}
const setErr = (m) => { const e = $('#formErr'); if (e) e.textContent = m; };
const FORMS = {
  async login(f) {
    const fd = new FormData(f), btn = $('button', f);
    btn.disabled = true;
    try { me = (await api('POST', '/api/login', { username: fd.get('username'), password: fd.get('password') })).user; await enter(); } catch (e) { setErr(e.message); btn.disabled = false; }
  },
  async password(f) {
    const fd = new FormData(f);
    if (fd.get('new1') !== fd.get('new2')) { setErr('Nowe hasła nie są takie same'); return; }
    try {
      await api('POST', '/api/password', { oldPassword: fd.get('old'), newPassword: fd.get('new1') });
      if (f.dataset.force) { me.mustChange = false; await enter(); } else { f.reset(); setErr(''); toast('Hasło zmienione'); }
    } catch (e) { setErr(e.message); }
  },
  async addMeasure(f) {
    const fd = new FormData(f), body = {};
    for (const k of Object.keys(MLAB)) body[k] = String(fd.get(k) || '').trim();
    try { await api('POST', '/api/measures', body); toast('Pomiar zapisany'); render(); } catch (e) { setErr(e.message); }
  },
  async addUser(f) {
    const fd = new FormData(f), body = { role: f.dataset.role, name: fd.get('name'), username: fd.get('username'), password: fd.get('password'), trainerId: fd.get('trainerId') ? Number(fd.get('trainerId')) : undefined };
    try {
      const { user } = await api('POST', '/api/users', body);
      closeModal(); showCreds(user, body.password, 'Konto utworzone'); render();
    } catch (e) { setErr(e.message); }
  },
  async resetPw(f) {
    const pw = new FormData(f).get('password');
    try {
      const { user } = await api('PATCH', '/api/users/' + f.dataset.id, { password: pw });
      closeModal(); showCreds(user, pw, 'Hasło zmienione'); render();
    } catch (e) { setErr(e.message); }
  },
};

document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go && !e.target.closest('[data-act]')) { if (go.dataset.go.startsWith('#/lib')) resetFilters(); navigate(go.dataset.go); return; }
  const el = e.target.closest('[data-act]');
  if (el && typeof A[el.dataset.act] === 'function') {
    Promise.resolve(A[el.dataset.act](el, e)).catch((err) => { if (me) toast(err.message || 'Wystąpił błąd'); });
  }
});
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-chg]');
  if (el && C[el.dataset.chg]) Promise.resolve(C[el.dataset.chg](el, e)).catch((err) => toast(err.message));
});
document.addEventListener('input', (e) => {
  const el = e.target.closest('[data-inp]');
  if (el && I[el.dataset.inp]) I[el.dataset.inp](el, e);
});
document.addEventListener('submit', (e) => {
  const f = e.target.closest('[data-form]');
  if (f && FORMS[f.dataset.form]) { e.preventDefault(); FORMS[f.dataset.form](f); }
});

// ====== Kalendarz i statystyki ======
const MONTHS_PL = ['Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec', 'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'];
const dkey = (t) => { const d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
const mondayOf = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; };
const st = { uid: null, tab: 'cal', y: 0, m: 0, day: '', ex: '', metric: 'weight' };
let STATS = null, STLIST = [], BODY = [];
const MLAB = { weight: ['Waga', 'kg'], waist: ['Talia', 'cm'], chest: ['Klatka', 'cm'], hips: ['Biodra', 'cm'], arm: ['Ramię', 'cm'], thigh: ['Udo', 'cm'] };
function bodyTab() {
  const own = st.uid === me.id, [lab, unit] = MLAB[st.metric];
  const asc = BODY.filter((m) => m[st.metric] != null).reverse();
  const form = own ? `<form class="card" data-form="addMeasure"><b>Nowy pomiar</b><p class="muted sm">Wpisz tylko to, co zmierzyłeś.</p><div class="grid2">${Object.entries(MLAB).map(([k, [l, u]]) => `<label>${l} (${u})<input name="${k}" inputmode="decimal" placeholder="–" autocomplete="off"></label>`).join('')}</div>
    <div class="err" id="formErr"></div><button class="btn" type="submit">Zapisz pomiar</button></form>` : '';
  let chart = '<p class="muted">Brak pomiarów.</p>';
  if (BODY.length) {
    const a = asc[0], b = asc[asc.length - 1], d = a && b ? Math.round((b[st.metric] - a[st.metric]) * 10) / 10 : 0;
    chart = `<div class="card"><select data-chg="bodyMetric" aria-label="Pomiar">${Object.entries(MLAB).map(([k, [l]]) => `<option value="${k}" ${k === st.metric ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${lineChart(asc.map((m) => ({ x: m.date, y: m[st.metric] })), ' ' + unit)}
      ${b ? `<p class="sm">${lab}: <b>${b[st.metric]} ${unit}</b>${asc.length > 1 ? ` · zmiana od pierwszego pomiaru: <b>${d > 0 ? '+' : ''}${d} ${unit}</b>` : ''}</p>` : ''}</div>
      <h3>Historia pomiarów</h3>${BODY.slice(0, 30).map((m) => `<div class="card row between"><div><b>${new Date(m.date).toLocaleDateString('pl-PL')}</b><small>${Object.entries(MLAB).filter(([k]) => m[k] != null).map(([k, [l, u]]) => `${l} ${m[k]} ${u}`).join(' · ')}</small></div>
      ${own || me.role === 'admin' ? `<button class="ghost danger sm" data-act="delMeasure" data-id="${m.id}" aria-label="Usuń">🗑</button>` : ''}</div>`).join('')}`;
  }
  return form + chart;
}

function lineChart(pts, unit) {
  if (pts.length < 2) return '<p class="muted sm">Za mało danych na wykres (potrzebne min. 2 treningi z tym ćwiczeniem).</p>';
  const W = 320, H = 150, P = 26;
  const ys = pts.map((p) => p.y), lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo || 1;
  const x = (i) => P + (i * (W - P * 1.4)) / (pts.length - 1), y = (v) => H - P - ((v - lo) / span) * (H - P * 1.8);
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.y).toFixed(1)}`).join(' ');
  const lab = (i) => new Date(pts[i].x).toLocaleDateString('pl-PL', { day: 'numeric', month: 'numeric' });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Wykres postępów">
    <line x1="${P}" y1="${H - P}" x2="${W - 6}" y2="${H - P}" class="ax"/>
    <path d="${path}" class="ln"/>
    ${pts.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.y).toFixed(1)}" r="3.5" class="dt"/>`).join('')}
    <text x="${P}" y="${y(hi) - 8}" class="tx">${hi}${unit}</text><text x="${P}" y="${H - P + 14}" class="tx">${lab(0)}</text>
    <text x="${W - 6}" y="${H - P + 14}" class="tx" text-anchor="end">${lab(pts.length - 1)}</text></svg>`;
}
function weekBars(workouts) {
  const now = mondayOf(Date.now()), weeks = [];
  for (let i = 11; i >= 0; i--) { const d = new Date(now); d.setDate(d.getDate() - i * 7); weeks.push({ t: d.getTime(), n: 0 }); }
  for (const w of workouts) { const k = mondayOf(w.date).getTime(), wk = weeks.find((x) => x.t === k); if (wk) wk.n++; }
  const max = Math.max(3, ...weeks.map((w) => w.n));
  return `<div class="bars">${weeks.map((w) => `<div class="bar" title="${w.n}"><i style="height:${Math.round((w.n / max) * 100)}%"></i><b>${w.n || ''}</b><small>${new Date(w.t).getDate()}.${new Date(w.t).getMonth() + 1}</small></div>`).join('')}</div>`;
}
function weekStreak(workouts) {
  const set = new Set(workouts.map((w) => mondayOf(w.date).getTime()));
  const d = mondayOf(Date.now());
  if (!set.has(d.getTime())) d.setDate(d.getDate() - 7); // bieżący tydzień jeszcze się może wydarzyć
  let n = 0;
  while (set.has(d.getTime())) { n++; d.setDate(d.getDate() - 7); }
  return n;
}
function calView(ws) {
  const byDay = new Map();
  for (const w of ws) { const k = dkey(w.date); (byDay.get(k) || byDay.set(k, []).get(k)).push(w); }
  const first = new Date(st.y, st.m, 1), lead = (first.getDay() + 6) % 7, days = new Date(st.y, st.m + 1, 0).getDate(), today = dkey(Date.now());
  let cells = '';
  for (let i = 0; i < lead; i++) cells += '<span class="cd off"></span>';
  for (let d = 1; d <= days; d++) {
    const k = `${st.y}-${st.m + 1}-${d}`, n = (byDay.get(k) || []).length;
    cells += `<button class="cd ${n ? 'has' : ''} ${k === today ? 'today' : ''} ${k === st.day ? 'sel' : ''}" data-act="calDay" data-k="${k}">${d}${n ? `<i>${n > 1 ? n : ''}</i>` : ''}</button>`;
  }
  const inMonth = ws.filter((w) => { const d = new Date(w.date); return d.getFullYear() === st.y && d.getMonth() === st.m; });
  const sel = st.day ? (byDay.get(st.day) || []) : [];
  return `<div class="card"><div class="row between calhead"><button class="ghost" data-act="calMove" data-d="-1" aria-label="Poprzedni miesiąc">‹</button>
      <b>${MONTHS_PL[st.m]} ${st.y}</b><button class="ghost" data-act="calMove" data-d="1" aria-label="Następny miesiąc">›</button></div>
    <div class="cal">${['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Nd'].map((x) => `<small class="wd">${x}</small>`).join('')}${cells}</div>
    <p class="muted sm center">W tym miesiącu: <b>${inMonth.length}</b> ${inMonth.length === 1 ? 'trening' : 'treningów'}${inMonth.length ? ` · ${inMonth.reduce((a, w) => a + w.minutes, 0)} min` : ''}</p></div>
    ${st.day ? `<h3>${st.day.split('-').reverse().join('.')}</h3>${sel.map(sumCard).join('') || '<p class="muted">Brak treningu tego dnia.</p>'}` : ''}`;
}
function sumCard(w) {
  return `<div class="card hist"><b>${esc(w.dayName || 'Trening')} · ${esc(w.planName || '')}</b>
    <small>${new Date(w.date).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })}${w.minutes ? ` · ${w.minutes} min` : ''} · ${w.exercises} ćw. · ${w.sets} serii${w.volume ? ` · objętość ${w.volume.toLocaleString('pl-PL')} kg` : ''}</small>${extras(w)}</div>`;
}
function statsTab(ws, exs) {
  const now = new Date(), week = mondayOf(Date.now()).getTime();
  const nMonth = ws.filter((w) => { const d = new Date(w.date); return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth(); }).length;
  const nWeek = ws.filter((w) => w.date >= week).length, withMin = ws.filter((w) => w.minutes);
  const avg = withMin.length ? Math.round(withMin.reduce((a, w) => a + w.minutes, 0) / withMin.length) : 0;
  const vol = ws.reduce((a, w) => a + w.volume, 0);
  const tile = (n, l) => `<div class="tile"><b>${n}</b><small>${l}</small></div>`;
  const ex = exs.find((e) => (e.exId || e.name) === st.ex) || exs[0];
  let prog = '';
  if (ex) {
    const pts = ex.points, a = pts[0], b = pts[pts.length - 1], tm_ = ex.mode === 'time', diff = tm_ ? b.secs - a.secs : Math.round((b.kg - a.kg) * 10) / 10;
    prog = tm_ ? `<h3>Postępy w ćwiczeniu</h3><div class="card"><select data-chg="statEx" aria-label="Ćwiczenie">${exs.map((e) => `<option value="${esc(e.exId || e.name)}" ${e === ex ? 'selected' : ''}>${esc(e.name)} (${e.count}×)</option>`).join('')}</select>
      ${lineChart(pts.map((p) => ({ x: p.date, y: p.secs })), ' s')}
      <p class="sm">Najdłuższa seria: <b>${fmtT(b.secs)}</b> ${pts.length > 1 ? `· zmiana od pierwszego treningu: <b class="${diff > 0 ? 'up' : ''}">${diff > 0 ? '+' : ''}${diff} s</b>` : ''}</p></div>` : `<h3>Postępy w ćwiczeniu</h3><div class="card"><select data-chg="statEx" aria-label="Ćwiczenie">${exs.map((e) => `<option value="${esc(e.exId || e.name)}" ${e === ex ? 'selected' : ''}>${esc(e.name)} (${e.count}×)</option>`).join('')}</select>
      ${lineChart(pts.map((p) => ({ x: p.date, y: p.kg })), ' kg')}
      <p class="sm">Najcięższa seria: <b>${b.kg} kg × ${esc(b.reps)}</b> ${pts.length > 1 ? `· zmiana od pierwszego treningu: <b class="${diff > 0 ? 'up' : ''}">${diff > 0 ? '+' : ''}${diff} kg</b>` : ''}</p>
      ${b.e1rm ? `<p class="muted sm">Szacowany max na 1 powtórzenie: ${b.e1rm} kg</p>` : ''}</div>`;
  } else prog = '<h3>Postępy w ćwiczeniach</h3><p class="muted">Wykresy pojawią się, gdy zapiszesz treningi z ciężarem (kg większe niż 0).</p>';
  return `<div class="tiles">${tile(nWeek, 'w tym tygodniu')}${tile(nMonth, 'w tym miesiącu')}${tile(ws.length, 'razem treningów')}
    ${tile(weekStreak(ws), 'tyg. z rzędu')}${tile(avg ? avg + ' min' : '–', 'średni czas')}${tile(vol ? (vol / 1000).toLocaleString('pl-PL', { maximumFractionDigits: 1 }) + ' t' : '–', 'podniesione łącznie')}</div>
    <h3>Treningi tygodniowo (12 tygodni)</h3><div class="card">${weekBars(ws)}</div>${prog}`;
}
function statsView() {
  const ws = STATS.workouts, tabs = [['cal', 'Kalendarz'], ['stats', 'Statystyki'], ['list', 'Lista'], ['body', 'Ciało']];
  const head = st.uid !== me.id ? `<div class="top"><button class="ghost" data-act="back">‹ Wstecz</button></div><h1>${esc(STATS.user.name)}</h1>` : '<h1>Historia</h1>';
  const body = st.tab === 'cal' ? calView(ws) : st.tab === 'stats' ? statsTab(ws, STATS.exercises) : st.tab === 'body' ? bodyTab()
    : STLIST.map((w) => histCard(w, st.uid === me.id || me.role === 'admin')).join('') || '<p class="muted">Brak zapisanych treningów.</p>';
  return `${head}<div class="seg">${tabs.map(([id, l]) => `<button class="${st.tab === id ? 'on' : ''}" data-act="sTab" data-t="${id}">${l}</button>`).join('')}</div>${body}`;
}
async function statsPage(uid) {
  const id = uid ? Number(uid) : me.id;
  if (st.uid !== id) { const n = new Date(); Object.assign(st, { uid: id, tab: 'cal', y: n.getFullYear(), m: n.getMonth(), day: dkey(Date.now()), ex: '' }); }
  const q = id === me.id ? '' : '?user=' + id;
  [STATS, STLIST, BODY] = await Promise.all([api('GET', '/api/stats' + q), st.tab === 'list' ? api('GET', `/api/workouts?user=${id}&limit=100`).then((r) => r.workouts) : [], st.tab === 'body' ? api('GET', '/api/measures' + q).then((r) => r.measures) : []]);
  return statsView();
}
PAGES.history = () => statsPage(null);
PAGES.stats = (id) => statsPage(id);
Object.assign(A, {
  sTab(el) { st.tab = el.dataset.t; render(); },
  calMove(el) { const d = new Date(st.y, st.m + Number(el.dataset.d), 1); st.y = d.getFullYear(); st.m = d.getMonth(); st.day = ''; $('#app').innerHTML = statsView(); },
  calDay(el) { st.day = st.day === el.dataset.k ? '' : el.dataset.k; $('#app').innerHTML = statsView(); },
});
C.statEx = (el) => { st.ex = el.value; $('#app').innerHTML = statsView(); };
C.bodyMetric = (el) => { st.metric = el.value; $('#app').innerHTML = statsView(); };

// ====== Start ======
(async function init() {
  try {
    me = (await api('GET', '/api/me')).user;
    await enter();
  } catch {
    if (!me) showLogin();
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
})();
