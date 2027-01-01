'use strict';
// מחברת המתכונים: פענוח בדפדפן, ניווט, חיפוש.
const KEY_STORE = 'mk1';
const subtle = crypto.subtle;
const $app = document.getElementById('app');
let DATA = null;
let KEY_B64 = null;
let KEY = null;
const imgCache = new Map();
const OFFL = { busy: false, msg: '' };

const b64uToBytes = (s) => {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};
const bytesToB64u = (b) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function decrypt(key, buf) {
  const u = new Uint8Array(buf);
  return subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12) }, key, u.slice(12));
}

// ---------- מפתח ----------
function takeKeyFromHash() {
  const m = location.hash.match(/[#&]k=([A-Za-z0-9_-]{43})/);
  if (!m) return null;
  history.replaceState(null, '', location.pathname + location.search);
  return m[1];
}

async function tryKey(b64) {
  try {
    const k = await subtle.importKey('raw', b64uToBytes(b64), 'AES-GCM', false, ['decrypt']);
    const res = await fetch('data.bin', { cache: 'no-cache' });
    const json = new TextDecoder().decode(await decrypt(k, await res.arrayBuffer()));
    DATA = JSON.parse(json);
    KEY = k; KEY_B64 = b64;
    try { localStorage.setItem(KEY_STORE, b64); } catch {}
    return true;
  } catch { return false; }
}

async function unlockWithPassword(pass) {
  const lock = await (await fetch('lock.json', { cache: 'no-cache' })).json();
  const base = await subtle.importKey('raw', new TextEncoder().encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  const wk = await subtle.deriveKey({ name: 'PBKDF2', salt: b64uToBytes(lock.salt), iterations: lock.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  try {
    const raw = new Uint8Array(await decrypt(wk, b64uToBytes(lock.wrapped)));
    return tryKey(bytesToB64u(raw));
  } catch { return false; }
}

function showLock() {
  $app.innerHTML = '';
  $app.append(document.getElementById('tpl-lock').content.cloneNode(true));
  const form = document.getElementById('lock-form');
  const err = $app.querySelector('.lock-err');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true; btn.textContent = '…';
    const ok = await unlockWithPassword(document.getElementById('lock-pass').value.trim());
    btn.disabled = false; btn.textContent = 'כניסה';
    if (ok) route(); else err.hidden = false;
  });
}

// ---------- מועדפים ואחרונים (נשמרים במכשיר) ----------
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch { return []; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const favs = () => store.get('fav1');
const isFav = (id) => favs().includes(id);
function toggleFav(id) { const f = favs(); const i = f.indexOf(id); i < 0 ? f.unshift(id) : f.splice(i, 1); store.set('fav1', f); return i < 0; }
function pushRecent(id) { const r = store.get('rec1').filter((x) => x !== id); r.unshift(id); store.set('rec1', r.slice(0, 15)); }
const byId = (id) => DATA.recipes.find((x) => x.id === id);
// יומן בישול: נשמר במכשיר. { id: { d: [תאריכים], s: דירוג 1-5, n: 'פעם הבאה…' } }
const jr = { all() { try { return JSON.parse(localStorage.getItem('jr1') || '{}'); } catch { return {}; } },
  get(id) { return this.all()[id] || { d: [], s: 0, n: '' }; },
  set(id, v) { const a = this.all(); if (!v.d.length && !v.s && !v.n) delete a[id]; else a[id] = v; try { localStorage.setItem('jr1', JSON.stringify(a)); } catch {} } };
// רשימת קניות: [{ t: טקסט, r: מזהה מתכון, d: סומן }]
const shop = { get() { try { return JSON.parse(localStorage.getItem('shop1') || '[]'); } catch { return []; } }, set(v) { try { localStorage.setItem('shop1', JSON.stringify(v)); } catch {} } };
const fmtDate = (s) => new Date(s).toLocaleDateString('he-IL', { day: 'numeric', month: 'short', year: 'numeric' });

// ---------- חיפוש ----------
const norm = (s) => (s || '').toLowerCase().replace(/[\u0591-\u05C7]/g, '').replace(/[׳']/g, "'").replace(/[״"]/g, '"').replace(/[-–־_]/g, ' ');
const srcs = (r) => r.sources || (r.source ? [r.source] : []);
const inCat = (r, c) => r.category === c || (r.also || []).includes(c);
const srcText = (r) => srcs(r).join(' ו');
function baseList(cat) {
  if (cat === '*') return DATA.recipes;
  if (cat === '★') return favs().map(byId).filter(Boolean);
  if (cat === '🕘') return store.get('rec1').map(byId).filter(Boolean);
  if (cat && DATA.recipes.some((r) => inCat(r, cat))) return DATA.recipes.filter((r) => inCat(r, cat));
  if (cat) return DATA.recipes.filter((r) => srcs(r).includes(cat) || r.tags.includes(cat));
  return DATA.recipes;
}
// ---------- מסננים (נשמרים בכתובת) ----------
const FKEYS = ['k', 't', 'o', 'g', 's', 'u', 'n'];
const CUT_GROUPS = [['🐄 בקר', ['אונטריב', 'אנטריקוט', 'מכסה אנטריקוט', 'אסאדו', 'שורט ריבס', 'בריסקט', 'צלי כתף', 'שייטל', 'שפיץ שייטל', 'סינטה', 'פילה בקר', 'פילה מדומה', 'פיקניה', 'דנבר', 'פלנק', 'פלאט איירון', 'נתח קצבים', 'צוואר', 'אוסובוקו', 'לחי', 'זנב שור', 'בשר ראש', 'בשר טחון']], ['🐔 עוף ועופות', ['פרגיות', 'ירכיים', 'שוקיים', 'כרעיים', 'חזה עוף', 'כנפיים', 'עוף שלם', 'עוף בחלקים', 'כבד עוף', 'אווז', 'ברווז', 'הודו']], ['🐑 טלה', ['כתף טלה', 'צלעות טלה', 'שוק טלה', 'חזה טלה', 'צוואר טלה']]];
function cutSort(xs, cc) { const ab = localStorage.getItem('nsort') === 'ab'; return xs.filter((x) => cc[x]).sort((a, b) => ab ? a.localeCompare(b, 'he') : cc[b] - cc[a] || a.localeCompare(b, 'he')); }
function cutCounts() { const c = {}; for (const r of DATA.recipes) for (const x of r.cuts || []) c[x] = (c[x] || 0) + 1; return c; }
const TECH = ['סו-ויד', 'מעשנה', 'טאבון', 'גריל'];
const K_ICON = { 'בשרי': '🥩', 'חלבי': '🧀', 'פרווה': '🌱' };
const T_LABEL = { 'מהיר': '⚡ עד 45 דק׳', 'בינוני': '⏳ עד שעתיים וחצי', 'ארוך': '🐢 ארוך / מראש' };
function filtersOf(p) { const f = {}; for (const k of FKEYS) if (p.get(k)) f[k] = p.get(k); return f; }
function applyFilters(list, f) {
  return list.filter((r) => (!f.k || r.kosher === f.k) && (!f.t || r.tb === f.t) && (!f.o || r.occ)
    && (!f.g || r.tags.includes(f.g)) && (!f.s || srcs(r).includes(f.s)) && (!f.u || r.sub === f.u || r.gsub === f.u) && (!f.n || (r.cuts || []).includes(f.n)));
}
function sourceCounts() {
  const c = {}; for (const r of DATA.recipes) for (const x of srcs(r)) c[x] = (c[x] || 0) + 1;
  const ab = localStorage.getItem('ssort') === 'ab';
  return Object.entries(c).sort((a, b) => ab ? a[0].localeCompare(b[0], 'he') : b[1] - a[1] || a[0].localeCompare(b[0], 'he'));
}
function filterBar(f) {
  const b = (k, v, label) => `<button class="fchip" data-fk="${k}" data-fv="${esc(v)}" aria-pressed="${f[k] === v}">${label}</button>`;
  const n = Object.keys(f).length;
  return `<div class="filters${n ? ' on' : ''}">
    <div class="frow">${Object.entries(K_ICON).map(([k, ic]) => b('k', k, `${ic} ${k}`)).join('')}<span class="fsep"></span>
      ${Object.entries(T_LABEL).map(([k, l]) => b('t', k, l)).join('')}<span class="fsep"></span>${b('o', '1', '🕯️ לשבת ולאירוח')}</div>
    <div class="frow">${TECH.map((g) => b('g', g, '#' + g)).join('')}
      <select class="fsel" aria-label="מקור"><option value="">👤 כל המקורות</option>${sourceCounts().filter(([s, c]) => c >= 2 || f.s === s).map(([s, c]) => `<option value="${esc(s)}"${f.s === s ? ' selected' : ''}>${esc(s)} (${c})</option>`).join('')}</select>
      <select class="fsel fcut" aria-label="נתח"><option value="">🔪 כל הנתחים</option>${(() => { const cc = cutCounts(); return CUT_GROUPS.map(([g, xs]) => { const o = xs.filter((x) => cc[x]).map((x) => `<option value="${esc(x)}"${f.n === x ? ' selected' : ''}>${esc(x)} (${cc[x]})</option>`).join(''); return o ? `<optgroup label="${g}">${o}</optgroup>` : ''; }).join(''); })()}</select>
      ${n ? '<button class="fclear" data-fk="*">✕ ניקוי</button>' : ''}</div>
  </div>`;
}
function search(q, cat, f = {}) {
  const list = applyFilters(baseList(cat), f);
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  const scored = [];
  for (const r of list) {
    const t = norm(r.title), meta = norm([r.category, ...(r.also || []), srcText(r), r.tags.join(' '), r.kosher, r.occ ? 'שבת אירוח' : ''].join(' ')), body = r._n || (r._n = norm(r.text));
    let score = 0, ok = true;
    for (const w of words) {
      if (t.includes(w)) score += 10;
      else if (meta.includes(w)) score += 4;
      else if (body.includes(w)) score += 1;
      else { ok = false; break; }
    }
    if (ok) scored.push([score, r]);
  }
  return scored.sort((a, b) => b[0] - a[0]).map((x) => x[1]);
}

// ---------- ניווט ----------
function params() { return new URLSearchParams(location.search); }
function go(qs, replace) {
  const url = location.pathname + (qs ? '?' + qs : '');
  const d = (history.state && history.state.d) || 0;
  history[replace ? 'replaceState' : 'pushState']({ d: replace ? d : d + 1 }, '', url);
  route();
}
function catEntries() {
  const counts = {};
  for (const r of DATA.recipes) for (const c of [r.category, ...(r.also || [])]) counts[c] = (counts[c] || 0) + 1;
  const mode = localStorage.getItem('csort') || 'ab';
  const tail = ['מדריכים', 'ארכיון'];
  const list = DATA.categories.filter((c) => counts[c]).map((c) => [c, counts[c]]);
  const main = list.filter(([c]) => !tail.includes(c)), end = list.filter(([c]) => tail.includes(c));
  if (mode === 'ab') main.sort((a, b) => a[0].localeCompare(b[0], 'he'));
  if (mode === 'n') main.sort((a, b) => b[1] - a[1]);
  return [...main, ...end];
}
const CSORT = [['ab', 'א-ב'], ['n', 'כמות'], ['meal', 'סדר ארוחה']];
function csortHtml() {
  const m = localStorage.getItem('csort') || 'ab';
  return `<span class="csort" role="group" aria-label="סידור קטגוריות">${CSORT.map(([k, l]) => `<button type="button" data-cs="${k}" aria-pressed="${k === m}">${l}</button>`).join('')}</span>`;
}
// ---------- רשימות נפתחות: לחיצה על הכותרת פותחת וסוגרת, המצב נשמר במכשיר ----------
const NCIC = { 'בשר': '🥩', 'עוף ועופות': '🍗', 'סלטים, רטבים וממרחים': '🥗', 'שרקוטרי וכבושים': '🥓', 'תוספות': '🥔', 'עוגות ועוגיות': '🍰' };
const CHEV = '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 6.5 9 12l5.5 5.5"/></svg>';
const tgOpen = (id, def = true) => { const v = localStorage.getItem('tg_' + id); return v == null ? def : v === '1'; };
// כותרת מתקפלת: tgHead(id, תוכן הכותרת, פתוח כברירת מחדל) ואחריה tgBody(id, תוכן)
const tgHead = (id, html, def = true, cls = '') => `<button type="button" class="tg-h ${cls}" data-tog="${esc(id)}" aria-expanded="${tgOpen(id, def)}">${html}${CHEV}</button>`;
const tgBody = (id, html, def = true) => `<div class="tg-b"${tgOpen(id, def) ? '' : ' hidden'}>${html}</div>`;
document.addEventListener('click', (e) => {
  const h = e.target.closest('[data-tog]'); if (!h) return;
  const box = h.closest('.sec-h') ? h.closest('.sec-h').nextElementSibling : h.nextElementSibling; if (!box) return;
  const open = box.hidden; box.hidden = !open; h.setAttribute('aria-expanded', open);
  localStorage.setItem('tg_' + h.dataset.tog, open ? '1' : '0');
});

function navItems(cat) {
  const special = [['', '🏠 מסך הבית', ''], ['*', '📚 כל המתכונים', DATA.recipes.length], ['★', '⭐ מועדפים', favs().length], ['🕘', '🕘 נצפו לאחרונה', store.get('rec1').length], ['👤', '👤 מקורות ומשפחה', sourceCounts().length], ['🛒', '🛒 רשימת קניות', shop.get().filter((x) => !x.d).length], ['🔪', '🔪 בישול לפי נתח', Object.keys(cutCounts()).length]];
  const btn = (c, label, n) => `<button class="nav-i" data-c="${esc(c)}" aria-pressed="${c === cat}">${esc(label)}<span class="n">${n}</span></button>`;
  const curN = params().get('n'), cc = cutCounts();
  // רשימת הנתחים נפתחת ונסגרת בלחיצה על הכותרת; המצב נשמר במכשיר (cutnav)
  const cutOpen = localStorage.getItem('cutnav') === '1' || ((cat === '🔪' || curN) && localStorage.getItem('cutnav') !== '0');
  const cutNav = `<div class="nav-cuts"${cutOpen ? '' : ' hidden'}>` + CUT_GROUPS.map(([g, xs]) => { const o = cutSort(xs, cc); return o.length ? tgHead('ng' + g, g, true, 'nav-cutg') + tgBody('ng' + g, o.map((x) => `<button class="nav-i nav-sub" data-c="*" data-n="${esc(x)}" aria-pressed="${curN === x}">${esc(x)}<span class="n">${cc[x]}</span></button>`).join('')) : ''; }).join('') + '</div>';
  const BOOK = 'ספר המתכונים', bookN = DATA.recipes.filter((r) => r.tags.includes(BOOK)).length;
  const bookBtn = bookN ? `<button class="nav-i" data-c="*" data-g="${BOOK}" aria-pressed="${params().get('g') === BOOK}">📒 #${BOOK}<span class="n">${bookN}</span></button>` : '';
  return `<div class="nav-group">${special.map((s) => (s[0] === '*' ? btn(...s).replace('aria-pressed="true"', `aria-pressed="${params().get('g') !== BOOK}"`) + bookBtn : s[0] === '🔪' ? `<button class="nav-i nav-cuth" data-ic="🥩" data-cuth="1" aria-expanded="${cutOpen}" aria-pressed="${cat === '🔪'}">${esc(s[1])}<span class="n">${s[2]}</span>${CHEV}</button>` + cutNav : btn(...s))).join('')}</div>
    <div class="nav-title">קטגוריות ${csortHtml()}</div>
    <div class="nav-group">${catEntries().map(([c, n]) => { if (!SUBS[c]) return btn(c, c, n);
      const open = tgOpen('nc' + c, c === cat);
      return `<button class="nav-i nav-cuth" data-ic="${NCIC[c] || '🍽️'}" data-ncat="${esc(c)}" aria-expanded="${open}" aria-pressed="${c === cat}">${esc(c)}<span class="n">${n}</span>${CHEV}</button><div class="nav-cuts"${open ? '' : ' hidden'}>` + SUBS[c].map(([s, ic]) => {
        const k = DATA.recipes.filter((r) => (r.category === c && r.sub === s || r.gsub === s && (r.also || []).includes(c))).length;
        return k ? `<button class="nav-i nav-sub" data-c="${esc(c)}" data-u="${esc(s)}" aria-pressed="${c === cat && params().get('u') === s}">${ic} ${esc(s)}<span class="n">${k}</span></button>` : '';
      }).join('') + '</div>'; }).join('')}</div>`;
}
function layout(cat, inner) {
  return `<div class="layout">
    <aside class="side" aria-label="קטגוריות">${navItems(cat)}</aside>
    <section class="content">${inner}</section>
  </div>`;
}
function bindNav(qKeep) {
  $app.querySelectorAll('.side, .chips').forEach((el) => el.addEventListener('click', (e) => {
    const h = e.target.closest('[data-cuth]');
    if (h) {
      const box = h.nextElementSibling, open = box.hidden;
      localStorage.setItem('cutnav', open ? '1' : '0');
      box.hidden = !open; h.setAttribute('aria-expanded', open);
      if (open && params().get('c') !== '🔪' && !params().get('n')) go('c=🔪', true);
      return;
    }
    const nc = e.target.closest('[data-ncat]');
    if (nc) {
      const box = nc.nextElementSibling, open = box.hidden, c = nc.dataset.ncat;
      localStorage.setItem('tg_nc' + c, open ? '1' : '0');
      box.hidden = !open; nc.setAttribute('aria-expanded', open);
      if (open && params().get('c') !== c) { const np = new URLSearchParams({ c }); go(np.toString(), !params().get('r')); }
      return;
    }
    const b = e.target.closest('[data-c]'); if (!b) return;
    const np = new URLSearchParams(); if (b.dataset.c) np.set('c', b.dataset.c);
    if (b.dataset.u) np.set('u', b.dataset.u);
    if (b.dataset.n) { np.set('n', b.dataset.n); go(np.toString(), true); return; }
    if (b.dataset.g) { np.set('g', b.dataset.g); go(np.toString(), true); return; }
    const q = qKeep && qKeep(); if (q) np.set('q', q);
    if (b.dataset.c && !params().get('r')) for (const k of FKEYS) if (k !== 'u' && params().get(k)) np.set(k, params().get(k));
    go(np.toString(), !params().get('r'));
  }));
}

// ---------- רשימה ----------
const shortTitle = (r) => r.source ? r.title.replace(new RegExp(`\\s*[-–]\\s*${r.source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`), '') : r.title;
const jrBadge = (r) => { const j = jr.get(r.id); const s = j.s || +r.rating || 0; return [s ? `<span class="jr-s" title="הדירוג שלכם">${'★'.repeat(s)}</span>` : '', j.d.length ? `<span title="מספר הפעמים שבישלתם">🍳 ×${j.d.length}</span>` : ''].join(''); };
const itemHtml = (r, showCat) => `
  <li><a class="card-r" href="?r=${r.id}">
    <span class="t">${isFav(r.id) ? '<span class="fv">★</span>' : ''}${esc(shortTitle(r))}</span>
    ${r.desc ? `<span class="d">${esc(r.desc)}</span>` : ''}
    <span class="m">${[showCat ? `<b>${esc(r.category)}</b>` : '', K_ICON[r.kosher] ? `<span class="k k-${r.kosher}">${r.kosher}</span>` : '', r.source ? `<span>👤 ${esc(srcText(r))}</span>` : '',
      r.time ? `<span>⏱ ${esc(r.time)}</span>` : '', r.yield ? `<span>🍽 ${esc(r.yield)}</span>` : '',
      r.images?.length ? '<span title="יש צילום של הדף המקורי">📷</span>' : '', jrBadge(r)].filter(Boolean).join('')}</span>
  </a></li>`;
const CAT_ICON = { 'בשר': '🥩', 'עוף ועופות': '🍗', 'טלה וכבש': '🐑', 'דגים': '🐟', 'חמין, תבשילים ומרקים': '🍲', 'מנות ראשונות': '🥟',
  'תוספות': '🥔', 'סלטים, רטבים וממרחים': '🥗', 'שרקוטרי וכבושים': '🥓', 'לחמים': '🍞', 'פיצות': '🍕', 'מאפים ופשטידות': '🥧',
  'עוגות ועוגיות': '🍪', 'קינוחים': '🍨', 'אוכל הודי מהלב היהודי': '🪷', 'משקאות וקוקטיילים': '🍹', 'מדריכים': '📖', 'ארכיון': '🗂️' };
const SUBS = { 'מדריכים': [['טכניקות וטמפרטורות', '🌡️'], ['נתחים ובשר', '🥩'], ['בריינים והמלחה', '🧂'], ['בישול באש', '🔥'], ['מטבח ובית', '🧽'], ['המדריכים של רון חיימוביץ', '🔪']], 'עוגות ועוגיות': [['עוגות', '🎂'], ['עוגות גבינה', '🧀'], ['בראוניז', '🍫'], ['עוגיות וביסקוטי', '🍪'], ['מאפים מתוקים', '🥐']], 'שרקוטרי וכבושים': [['פסטרמה ובשר כבוש', '🥓'], ['ג׳רקי ובשר מיובש', '🥩'], ['בייקון ופייקון', '🔥'], ['דגים כבושים ומעושנים', '🐟']], 'תוספות': [['תפוחי אדמה', '🥔'], ['בטטה', '🍠'], ['אורז, דגנים ופסטה', '🍚'], ['ירקות', '🥦']], 'סלטים, רטבים וממרחים': [['סלטים', '🥗'], ['ממרחים ומטבלים', '🫙'], ['רטבים וגלייזים', '🥫'], ['ריבות וכבושים', '🍯']], 'בשר': [['על האש וגריל', '🔥'], ['קדרה ותנור', '🍲'], ['טחון וקציצות', '🍔']],
  'קינוחים': [['גלידות וקינוחים קפואים', '🍨'], ['טראפלס, כדורים וממתקים', '🍬'], ['קרמים, פודינגים וטארטים', '🍮'], ['פנקייק, קרפים וחביתיות', '🥞']],
  'עוף ועופות': [['בתנור ובמחבת', '🍗'], ['קדרות ותבשילים', '🥘'], ['מעשנה, גריל ושאוורמה', '🔥'], ['אווז', '🦆']] };
const subIcon = (c, s) => (SUBS[c] || []).find(([n]) => n === s)?.[1] || '•';
function linkLabel(u) {
  let h = ''; try { h = new URL(u).hostname.replace(/^www\.|^he\.|^m\./, ''); } catch {}
  if (/youtu/.test(h)) return ['▶️', /shorts/.test(u) ? 'סרטון קצר ביוטיוב' : 'סרטון ביוטיוב'];
  if (/facebook|fb\./.test(h)) return ['📘', /reel|watch|videos/.test(u) ? 'סרטון בפייסבוק' : 'פוסט בפייסבוק'];
  if (/instagram/.test(h)) return ['📸', 'אינסטגרם'];
  if (/tiktok/.test(h)) return ['🎵', 'טיקטוק'];
  return ['🌐', h || 'קישור'];
}
const catIcon = (c) => CAT_ICON[c] || '🍽️';
function homeDashboard() {
  // במסך הבית רק 2 מכל אחד; השאר בלחיצה על "הכל"
  const rec = store.get('rec1').map(byId).filter(Boolean);
  const fav = favs().map(byId).filter(Boolean);
  const strip = (title, c, list) => list.length ? `
    <div class="sec-h">${tgHead('h' + c, `<h2>${title}</h2>`)}${list.length > 2 ? `<a href="?c=${encodeURIComponent(c)}" data-c="${esc(c)}">הכל (${list.length}) ‹</a>` : ''}</div>
    ${tgBody('h' + c, `<ul class="list">${list.slice(0, 2).map((r) => itemHtml(r, true)).join('')}</ul>`)}` : '';
  const cnt = (f) => applyFilters(DATA.recipes, f).length;
  const idea = (f, ic, nm) => `<a class="idea" href="?c=*&${new URLSearchParams(f)}"><span class="ic">${ic}</span><span class="nm">${nm}</span><span class="n">${cnt(f)}</span></a>`;
  return `${strip('🕘 נצפו לאחרונה', '🕘', rec)}${strip('⭐ מועדפים', '★', fav)}
    <div class="sec-h">${tgHead('hidea', '<h2>רעיונות מהירים</h2>')}</div>
    <div class="tg-b"${tgOpen('hidea') ? '' : ' hidden'}><div class="ideas">${idea({ t: 'מהיר' }, '⚡', 'מהיר לערב חול')}${idea({ o: '1' }, '🕯️', 'לשבת ולאירוח')}${idea({ k: 'חלבי' }, '🧀', 'חלבי')}${idea({ k: 'פרווה' }, '🌱', 'פרווה')}${idea({ g: 'סו-ויד' }, '🌡️', 'סו-ויד')}${idea({ g: 'מעשנה' }, '💨', 'מעשנה')}${idea({ g: 'גריל' }, '🍢', 'מנגל וגריל')}${idea({ g: 'טאבון' }, '🧱', 'טאבון')}${idea({ g: 'בישול באש' }, '🔥', 'בישול באש')}${byId('bsrRef1') ? `<a class="idea" href="?r=bsrRef1"><span class="ic">📌</span><span class="nm">דף עזר לבשר</span><span class="n">טבלאות</span></a>` : ''}${byId('T0WWDlY') ? `<a class="idea" href="?r=T0WWDlY"><span class="ic">📝</span><span class="nm">פתק הכנת בשר</span><span class="n">פתק</span></a>` : ''}${(() => { const pool = DATA.recipes.filter((r) => !['מדריכים', 'ארכיון'].includes(r.category)); const r = pool[Math.floor(Math.random() * pool.length)]; return r ? `<a class="idea" href="?r=${r.id}"><span class="ic">🎲</span><span class="nm">הפתעה</span><span class="n">מתכון אקראי</span></a>` : ''; })()}</div></div>
    <div class="sec-h">${tgHead('hcat', '<h2>קטגוריות</h2>')}${csortHtml()}</div>
    ${tgBody('hcat', `<div class="tiles">${catEntries().map(([c, n]) => `
      <a class="tile" href="?c=${encodeURIComponent(c)}"><span class="ic">${catIcon(c)}</span><span class="nm">${esc(c)}</span><span class="n">${n}</span></a>`).join('')}</div>`)}
    ${DATA.family.length ? `<div class="sec-h">${tgHead('hfam', '<h2>👪 מהמשפחה</h2>')}<a href="?c=👤" data-c="👤">כל המקורות ‹</a></div>${tgBody('hfam', personTiles(sourceCounts().filter(([s]) => DATA.family.includes(s))))}` : ''}`;
}

function heroHtml() {
  const now = new Date(), h = now.getHours(), dow = now.getDay();
  const hello = h < 5 ? 'לילה טוב' : h < 12 ? 'בוקר טוב' : h < 17 ? 'צהריים טובים' : h < 21 ? 'ערב טוב' : 'לילה טוב';
  const pool = DATA.recipes.filter((r) => !['מדריכים', 'ארכיון'].includes(r.category));
  // מתכון היום: קבוע לכל היום, מתחלף בחצות
  const day = Math.floor((now - now.getTimezoneOffset() * 6e4) / 864e5);
  const pick = pool[(day * 2654435761 >>> 0) % pool.length];
  const shabbat = dow === 4 || dow === 5;
  const mood = dow === 6 ? 'שבת שלום! מה נשאר לחמם, ומה מכינים למוצ״ש?' : shabbat ? 'מתכוננים לשבת? יש פה רעיונות לחמין, לאירוח ולקינוח.' : h < 11 ? 'מה אופים ומבשלים היום?' : h < 17 ? 'מה מכינים לארוחת ערב?' : 'משהו מהיר לערב, או מתכננים את מחר?';
  const cnt = (f) => applyFilters(DATA.recipes, f).length;
  const act = (href, ic, label, n) => `<a class="hq" href="${href}"><span class="hq-ic">${ic}</span><span>${label}</span>${n != null ? `<b>${n}</b>` : ''}</a>`;
  const shopN = shop.get().filter((x) => !x.d).length, favN = favs().length;
  const quick = [
    shabbat || dow === 6 ? act('?c=*&o=1', '🕯️', 'לשבת ולאירוח', cnt({ o: '1' })) : act('?c=*&t=' + encodeURIComponent('מהיר'), '⚡', 'מהיר לערב', cnt({ t: 'מהיר' })),
    favN ? act('?c=★', '⭐', 'המועדפים שלי', favN) : act('?c=👤', '👪', 'מתכוני המשפחה', null),
    act('?c=*&g=' + encodeURIComponent('ספר המתכונים'), '📒', '#ספר המתכונים', cnt({ g: 'ספר המתכונים' })),
    act('?c=🔪', '🔪', 'לפי נתח', null),
    shopN ? act('?c=🛒', '🛒', 'רשימת קניות', shopN) : '',
  ].join('');
  const last = store.get('rec1').map(byId).filter(Boolean)[0];
  const meta = (r) => [catIcon(r.category) + ' ' + r.category, r.time && '⏱ ' + r.time, srcs(r).length && '✍️ ' + srcText(r)].filter(Boolean).map(esc).join(' · ');
  return `<section class="hero">
    <div class="hero-in">
      <div class="hero-kicker">${hello} 👋</div>
      <h1 class="hero-t">מחברת המתכונים</h1>
      <p class="hero-s">${esc(mood)}</p>
      <div class="hero-q">${quick}</div>
      ${last ? `<a class="hero-last" href="?r=${last.id}"><span>↩︎ להמשיך מאיפה שעצרתם:</span> <b>${esc(shortTitle(last))}</b></a>` : ''}
    </div>
    <aside class="hero-card">
      <div class="hc-k">✨ מתכון היום</div>
      <a class="hc-t" href="?r=${pick.id}">${esc(shortTitle(pick))}</a>
      <div class="hc-m">${meta(pick)}</div>
      ${pick.desc ? `<p class="hc-d">${esc(pick.desc)}</p>` : ''}
      <div class="hc-b"><a class="hc-go" href="?r=${pick.id}">לפתיחת המתכון</a><button class="hc-rand" data-act="rand" title="מתכון אקראי">🎲 תפתיעו אותי</button></div>
    </aside>
    <div class="hero-foot">${DATA.recipes.length} מתכונים · ${catEntries().length} קטגוריות · ${DATA.family.length} בני משפחה</div>
    <div class="offl"><button type="button" id="offl-btn">📥 שמירה לשימוש בלי אינטרנט</button><span id="offl-st" class="offl-st">${OFFL.msg}</span></div>
  </section>`;
}

function personTiles(list) {
  return `<div class="ideas">${list.map(([s, c]) => `<a class="idea" href="?c=*&s=${encodeURIComponent(s)}"><span class="ic">${srcIcon(s)}</span><span class="nm">${esc(s)}</span><span class="n">${c}</span></a>`).join('')}</div>`;
}
// קבוצות מקורות: משפחה (family.json), חברים / שפים / אתרים (sources.json)
const SGROUPS = [['משפחה', '👪', 'מהמשפחה'], ['חברים', '🤝', 'חברים'], ['שפים', '👨‍🍳', 'שפים ויוצרי תוכן'], ['אתרים', '🌐', 'אתרים, ספרים ומסעדות']];
function srcGroup(s) {
  if (DATA.family.includes(s)) return 'משפחה';
  for (const [g, list] of Object.entries(DATA.groups || {})) if (list.includes(s)) return g;
  return '';
}
function srcIcon(s) { const g = srcGroup(s); return (SGROUPS.find((x) => x[0] === g) || [0, '❔'])[1]; }
function renderSources() {
  document.title = 'מקורות ומשפחה';
  const all = sourceCounts();
  $app.innerHTML = layout('👤', `
    <div class="list-head"><h1>👤 מקורות ומשפחה</h1><span class="count">${all.length} מקורות</span></div>
    <div class="ssort-row">סידור: <span class="csort">${[['n', 'לפי כמות מתכונים'], ['ab', 'א-ב']].map(([k, l]) => `<button type="button" data-ss="${k}" aria-pressed="${(localStorage.getItem('ssort') || 'n') === k}">${l}</button>`).join('')}</span></div>
    ${[...SGROUPS, ['', '❔', 'עוד לא מסווג']].map(([g, ic, label], i) => { const list = all.filter(([s]) => srcGroup(s) === g); return list.length ? `<div class="sec-h">${tgHead('sg' + i, `<h2>${ic} ${label} <span class="count">${list.length}</span></h2>`)}</div>${tgBody('sg' + i, personTiles(list))}` : ''; }).join('')}`);
  bindNav();
}
function renderCuts() {
  document.title = 'בישול לפי נתח';
  const cc = cutCounts();
  $app.innerHTML = layout('🔪', `
    <div class="list-head"><h1>🔪 בישול לפי נתח</h1><span class="count">${Object.keys(cc).length} נתחים</span></div>
    <div class="ssort-row">סידור: <span class="csort">${[['n', 'לפי כמות מתכונים'], ['ab', 'א-ב']].map(([k, l]) => `<button type="button" data-ns="${k}" aria-pressed="${(localStorage.getItem('nsort') || 'n') === k}">${l}</button>`).join('')}</span></div>
    ${CUT_GROUPS.map(([g, xs]) => { const o = cutSort(xs, cc); return o.length ? `<div class="sec-h">${tgHead('cg' + g, `<h2>${g}</h2>`)}</div>` + tgBody('cg' + g, `<div class="ideas">${o.map((x) => `<a class="idea" href="?c=*&n=${encodeURIComponent(x)}"><span class="nm">${esc(x)}</span><span class="n">${cc[x]}</span></a>`).join('')}</div>`) : ''; }).join('')}
    <p class="muted" style="margin-top:14px">הנתח מזוהה אוטומטית מהכותרת ומרשימת המצרכים.</p>`);
  bindNav();
}
function renderShop() {
  document.title = 'רשימת קניות';
  const list = shop.get();
  const groups = {}; list.forEach((x, i) => (groups[x.r] ||= []).push([x, i]));
  $app.innerHTML = layout('🛒', `
    <div class="list-head"><h1>🛒 רשימת קניות</h1><span class="count">${list.filter((x) => !x.d).length} פריטים</span></div>
    ${list.length ? `<div class="shop-tools"><button data-sh="wa">💬 שליחה לווטסאפ</button><button data-sh="done">🧹 הסרת מה שסומן</button><button data-sh="all">🗑️ ניקוי הכל</button></div>
    ${Object.entries(groups).map(([rid, items]) => `<div class="shop-g"><div class="sec-h"><h2><a href="?r=${rid}">${esc(byId(rid) ? shortTitle(byId(rid)) : 'מתכון')}</a></h2><button class="shop-rm" data-rm="${rid}">הסרה</button></div>
      <ul class="shop-l">${items.map(([x, i]) => `<li data-i="${i}" class="${x.d ? 'done' : ''}">${esc(x.t)}</li>`).join('')}</ul></div>`).join('')}
    <p class="jr-hint">לחיצה על פריט מסמנת שקניתם. הרשימה נשמרת במכשיר הזה.</p>`
    : '<p class="empty">הרשימה ריקה. בדף מתכון לוחצים "🛒 לרשימת הקניות".</p>'}`);
  bindNav();
  $app.querySelector('.content').addEventListener('click', async (e) => {
    const li = e.target.closest('.shop-l li'), b = e.target.closest('[data-sh],[data-rm]'); let v = shop.get();
    if (li) { v[+li.dataset.i].d = !v[+li.dataset.i].d; shop.set(v); li.classList.toggle('done'); return; }
    if (!b) return;
    if (b.dataset.rm) { shop.set(v.filter((x) => x.r !== b.dataset.rm)); return renderShop(); }
    if (b.dataset.sh === 'done') { shop.set(v.filter((x) => !x.d)); return renderShop(); }
    if (b.dataset.sh === 'all') { if (confirm('לנקות את כל הרשימה?')) { shop.set([]); renderShop(); } return; }
    if (b.dataset.sh === 'wa') {
      const text = '*🛒 רשימת קניות*\n' + Object.entries(groups).map(([rid, items]) => `\n_${byId(rid) ? shortTitle(byId(rid)) : ''}_\n` + items.filter(([x]) => !x.d).map(([x]) => '• ' + x.t).join('\n')).join('\n');
      if (navigator.share && /Android|iPhone|iPad/i.test(navigator.userAgent)) { try { await navigator.share({ text }); return; } catch (err) { if (err.name === 'AbortError') return; } }
      window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
    }
  });
}
function renderHome() {
  const p = params();
  const q = p.get('q') || '';
  const cat = p.get('c') || '';
  const f = filtersOf(p);
  document.title = 'מתכונים';
  const label = SUBS[cat] && f.u ? `${cat} · ${subIcon(cat, f.u)} ${f.u}` : cat === '*' && f.s && Object.keys(f).length === 1 ? `${srcIcon(f.s)} ${f.s}` : cat === '★' ? '⭐ מועדפים' : cat === '🕘' ? '🕘 נצפו לאחרונה' : cat === '*' ? '📚 כל המתכונים' : cat || 'תוצאות חיפוש';
  const chips = [['', '🏠'], ['*', 'הכל'], ['★', '⭐'], ['🕘', '🕘'], ...catEntries().map(([c]) => [c, c])];
  $app.innerHTML = layout(cat, `
    ${cat ? '' : heroHtml()}
    <div class="search${cat ? '' : ' in-hero'}"><input id="q" type="search" placeholder="חיפוש מתכון, מצרך, מקור…" value="${esc(q)}" autocomplete="off"></div>
    <div class="chips" role="toolbar">${chips.map(([c, l]) => `<button class="chip" data-c="${esc(c)}" aria-pressed="${c === cat && !(c === '*' && f.g === 'ספר המתכונים')}">${esc(l)}</button>` + (c === '' ? `<button class="chip" data-c="*" data-g="ספר המתכונים" aria-pressed="${cat === '*' && f.g === 'ספר המתכונים'}">📒 ספר המתכונים</button>` : '')).join('')}</div>
    ${SUBS[cat] ? `<div class="subnav">${[['', 'הכל'], ...SUBS[cat].map(([s, ic]) => [s, `${ic} ${s}`])].map(([s, l]) => `<button class="subchip" data-su="${esc(s)}" aria-pressed="${(f.u || '') === s}">${l}</button>`).join('')}</div>` : ''}
    ${cat || q ? filterBar(f) : ''}
    <div class="list-head"><h1>${esc(label)}</h1><span class="count"></span></div>
    <div class="results"></div>`);
  const input = $app.querySelector('#q');
  const draw = () => {
    const res = search(input.value, cat, f);
    $app.querySelector('.list-head').hidden = false;
    $app.querySelector('.count').textContent = `${res.length} מתכונים`;
    const box = $app.querySelector('.results');
    if (!res.length) {
      box.innerHTML = Object.keys(f).length ? '<p class="empty">אין מתכונים שמתאימים לכל המסננים. נסו להסיר אחד.</p>' : `<p class="empty">${cat === '★' ? 'עוד אין מועדפים. לחצו ⭐ בדף מתכון כדי להוסיף.' : cat === '🕘' ? 'עוד לא נצפו מתכונים במכשיר הזה.' : 'לא נמצאו מתכונים'}</p>`;
      return;
    }
    if (!cat && !input.value.trim() && !Object.keys(f).length) {
      $app.querySelector('.list-head').hidden = true;
      box.innerHTML = homeDashboard();
    } else {
      if (SUBS[cat] && !f.u && !input.value.trim()) {
        box.innerHTML = SUBS[cat].map(([s, ic]) => { const l = res.filter((r) => r.sub === s); return l.length ? `<div class="sec-h sub-h" id="sub-${esc(s)}">${tgHead('sg' + cat + s, `<h2>${ic} ${esc(s)}</h2>`)}<span class="n">${l.length}</span></div>${tgBody('sg' + cat + s, `<ul class="list">${l.map((r) => itemHtml(r, false)).join('')}</ul>`)}` : ''; }).join('')
          + (res.some((r) => !r.sub) ? `<div class="sec-h sub-h"><h2>• אחר</h2></div><ul class="list">${res.filter((r) => !r.sub).map((r) => itemHtml(r, false)).join('')}</ul>` : '');
      } else
      box.innerHTML = `<ul class="list">${res.map((r) => itemHtml(r, !cat || cat === '*' || cat === '★' || cat === '🕘')).join('')}</ul>`;
    }
  };
  draw();
  $app.querySelector('[data-act=rand]')?.addEventListener('click', () => {
    const pool = DATA.recipes.filter((r) => r.category !== 'מדריכים' && r.category !== 'ארכיון');
    go('r=' + pool[Math.floor(Math.random() * pool.length)].id);
  });
  input.addEventListener('input', () => {
    draw();
    const np = params(); input.value ? np.set('q', input.value) : np.delete('q');
    history.replaceState(null, '', location.pathname + (np.toString() ? '?' + np : ''));
  });
  bindNav(() => input.value);
  const setF = (k, v) => {
    const np = params();
    if (k === '*') FKEYS.filter((x) => x !== 'u').forEach((x) => np.delete(x)); else if (!v || np.get(k) === v) np.delete(k); else np.set(k, v);
    if (input.value) np.set('q', input.value);
    if (!np.get('c') && !np.get('q') && FKEYS.some((x) => np.get(x))) np.set('c', '*');
    go(np.toString(), true);
  };
  $app.querySelector('.subnav')?.addEventListener('click', (e) => { const b = e.target.closest('[data-su]'); if (b) setF('u', b.dataset.su); });
  $app.querySelector('.filters')?.addEventListener('click', (e) => { const b = e.target.closest('[data-fk]'); if (b) setF(b.dataset.fk, b.dataset.fv); });
  $app.querySelector('.fsel:not(.fcut)')?.addEventListener('change', (e) => setF('s', e.target.value));
  $app.querySelector('.fcut')?.addEventListener('change', (e) => setF('n', e.target.value));
  const active = $app.querySelector('.chip[aria-pressed="true"]');
  if (active && cat) active.scrollIntoView({ inline: 'center', block: 'nearest' });
}

async function loadImg(el, img) {
  try {
    let url = imgCache.get(img.id);
    if (!url) {
      const buf = await (await fetch('i/' + img.id)).arrayBuffer();
      url = URL.createObjectURL(new Blob([await decrypt(KEY, buf)], { type: img.type }));
      imgCache.set(img.id, url);
    }
    el.src = url;
    el.onclick = () => window.open(url, '_blank');
  } catch { el.alt = 'התמונה לא נטענה'; }
}

// ---------- טיימרים ----------
const timers = [];
function addTimerLinks(root) {
  const re = /(\d+(?:[.,]\d+)?)(?:\s*[-–]\s*(\d+))?\s*(דקות|דק'|דקה|שעות|שעה|שעתיים)/g;
  root.querySelectorAll('.steps li, .body p, .tip').forEach((el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) {
      if (!re.test(n.nodeValue)) continue; re.lastIndex = 0;
      const frag = document.createDocumentFragment(); let last = 0, m;
      while ((m = re.exec(n.nodeValue))) {
        frag.append(n.nodeValue.slice(last, m.index));
        const hi = parseFloat((m[2] || m[1]).replace(',', '.'));
        const mins = /שע/.test(m[3]) ? hi * 60 : hi;
        const b = document.createElement('button'); b.className = 'tm'; b.type = 'button'; b.dataset.min = mins; b.innerHTML = '<i class="tmi">⏱ </i>'; b.append(m[0]);
        frag.append(b); last = m.index + m[0].length;
      }
      frag.append(n.nodeValue.slice(last)); n.replaceWith(frag);
    }
  });
}
function startTimer(min, label) {
  const end = Date.now() + min * 60000;
  const t = { end, label, el: document.createElement('div') };
  t.el.className = 'timer';
  const uid = 'hg' + Math.random().toString(36).slice(2, 8);
  t.el.innerHTML = `<svg class="hg" viewBox="0 0 24 32" aria-hidden="true">
    <defs>
      <clipPath id="${uid}t"><path d="M5 3h14c0 7-6 10-7 13C11 13 5 10 5 3z"/></clipPath>
      <clipPath id="${uid}b"><path d="M12 16c1 3 7 6 7 13H5c0-7 6-10 7-13z"/></clipPath>
    </defs>
    <rect class="sand st" clip-path="url(#${uid}t)" x="0" y="3" width="24" height="13"/>
    <rect class="sand sb" clip-path="url(#${uid}b)" x="0" y="29" width="24" height="0"/>
    <line class="stream" x1="12" y1="16" x2="12" y2="29"/>
    <path class="glass" d="M5 3h14c0 7-6 10-7 13 1 3 7 6 7 13H5c0-7 6-10 7-13C11 13 5 10 5 3z"/>
    <path class="cap" d="M3 2h18M3 30h18"/>
  </svg><span class="tl"></span><span class="tt"></span><button aria-label="ביטול">✕</button>`;
  const total = min * 60;
  t.el.querySelector('.tl').textContent = label;
  t.el.querySelector('button').onclick = () => { clearInterval(t.iv); t.el.remove(); timers.splice(timers.indexOf(t), 1); };
  let box = document.querySelector('.timers'); if (!box) { box = document.createElement('div'); box.className = 'timers'; document.body.append(box); }
  box.append(t.el); timers.push(t);
  const tick = () => {
    const left = Math.max(0, Math.round((t.end - Date.now()) / 1000));
    t.el.querySelector('.tt').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    const f = total ? left / total : 0; // החלק שנשאר למעלה
    const st = t.el.querySelector('.st'), sb = t.el.querySelector('.sb');
    st.setAttribute('y', 3 + 13 * (1 - f)); st.setAttribute('height', 13 * f);
    sb.setAttribute('y', 29 - 13 * (1 - f)); sb.setAttribute('height', 13 * (1 - f));
    t.el.querySelector('.stream').style.display = left ? '' : 'none';
    if (!left) { clearInterval(t.iv); t.el.classList.add('ring'); try { navigator.vibrate && navigator.vibrate([400, 200, 400, 200, 400]); } catch {} beep(); }
  };
  tick(); t.iv = setInterval(tick, 1000);
  toast(`טיימר ל-${min >= 60 && min % 60 === 0 ? min / 60 + ' שעות' : min + ' דקות'} הופעל`);
}
function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, .5, 1].forEach((d) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ctx.destination); g.gain.setValueAtTime(.25, ctx.currentTime + d); o.start(ctx.currentTime + d); o.stop(ctx.currentTime + d + .3); });
  } catch {}
}

// ---------- מתכון ----------
let wakeLock = null;
// חומרים לצד ההכנה במסך רחב
function splitIngredients(body) {
  const h = body.querySelector('h2#ing');
  if (!h || !body.querySelector('#steps')) return;
  const col = document.createElement('aside'); col.className = 'ing-col';
  const main = document.createElement('div'); main.className = 'main-col';
  const nodes = [...body.childNodes];
  const start = nodes.indexOf(h);
  let end = nodes.findIndex((n, k) => k > start && n.tagName === 'H2');
  if (end < 0) end = nodes.length;
  // פתיח (מה שלפני המצרכים) נשאר למעלה, גם בנייד
  const intro = document.createElement('div'); intro.className = 'intro';
  nodes.forEach((n, k) => (k < start ? intro : k < end ? col : main).appendChild(n));
  if (intro.textContent.trim() || intro.querySelector('img')) body.append(intro);
  body.append(col, main); body.classList.add('split');
}

// הכפלת כמויות: הכמות הראשונה בכל שורת מצרך (מספר, שבר, טווח, חצי/רבע)
const FR = { '½': .5, '¼': .25, '¾': .75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': .125 };
const numOf = (s) => { s = s.trim().replace(',', '.'); if (s === 'חצי') return .5; if (s === 'רבע') return .25;
  let m; if ((m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/))) return +m[1] + m[2] / m[3]; if ((m = s.match(/^(\d+)\/(\d+)$/))) return m[1] / m[2];
  if ((m = s.match(/^(\d*)([½¼¾⅓⅔⅛])$/))) return (+m[1] || 0) + FR[m[2]]; return parseFloat(s); };
function fmtNum(v) {
  if (v >= 100) return String(Math.round(v / 5) * 5);
  if (v >= 10) return String(Math.round(v));
  const whole = Math.floor(v), rest = v - whole;
  const opts = [[0, ''], [.125, '⅛'], [.25, '¼'], [1 / 3, '⅓'], [.5, '½'], [2 / 3, '⅔'], [.75, '¾'], [1, '']];
  const [fv, fs] = opts.reduce((a, b) => (Math.abs(b[0] - rest) < Math.abs(a[0] - rest) ? b : a));
  const w = whole + (fv === 1 ? 1 : 0);
  return w && fs ? `${w}${fs}` : fs || String(w || (v ? '¼' : 0));
}
const QTY = '(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d*[½¼¾⅓⅔⅛]|\\d+(?:[.,]\\d+)?)';
const QRE = new RegExp(`^(\\s*)(${QTY}|חצי|רבע)(?:(\\s*[-–]\\s*)(${QTY}))?(?=[\\s(א-ת"'a-z]|$)`);
// מתכון לפי ק"ג (perkg בראש הקובץ): בוחרים משקל, והכמויות מדויקות לעשירית הגרם (חשוב במלח כבישה)
const fmtExact = (v, u) => String(u === 'ק"ג' || u === 'ליטר' ? +v.toFixed(2) : v >= 100 ? Math.round(v) : +v.toFixed(1));
function fmtSpoon(tsp) {
  const big = tsp >= 3, v = big ? tsp / 3 : tsp, t = fmtNum(v);
  return t === '1' ? (big ? 'כף' : 'כפית') : `${t} ${v > 1 ? (big ? 'כפות' : 'כפיות') : (big ? 'כף' : 'כפית')}`;
}
function setupPerKg(body, r) {
  const qs = [];
  for (const li of body.querySelectorAll('ul.ingredients li')) {
    const w = document.createTreeWalker(li, NodeFilter.SHOW_TEXT); let tn;
    while ((tn = w.nextNode()) && !tn.nodeValue.trim());
    const m = tn?.nodeValue.match(/^(\s*)(\d+(?:\.\d+)?)(?= (גרם|ק"ג|ליטר)(?= |$))/);
    if (!m) continue;
    const mk = (f, t) => { const s = document.createElement('span'); s.className = 'q'; s.textContent = t; qs.push([s, f, t]); return s; };
    const a = +m[2], u = m[3]; let rest = tn.nodeValue.slice(m[0].length);
    const out = [m[1], mk((x) => fmtExact(a * x, u), m[2])];
    const p = rest.match(/\((\d*[½¼¾⅓⅔⅛]|\d+(?:\.\d+)?) כפי(?:ו)?ת\)/);
    if (p) { const t = numOf(p[1]); out.push(rest.slice(0, p.index + 1), mk((x) => fmtSpoon(t * x), fmtSpoon(t)), ')'); rest = rest.slice(p.index + p[0].length); }
    tn.replaceWith(...out, rest);
  }
  const bar = document.createElement('div'); bar.className = 'scale perkg';
  bar.innerHTML = `<span>⚖️ כמה ק"ג ${esc(r.perkg)}?</span>${[1, 1.5, 2, 3, 4, 5].map((x) => `<button type="button" data-x="${x}" aria-pressed="${x === 1}">${x}</button>`).join('')}<label>משקל אחר <input type="number" inputmode="decimal" min="0.3" max="20" step="0.05" placeholder="1.35"></label>`;
  body.before(bar);
  const inp = bar.querySelector('input');
  const yEl = [...$app.querySelectorAll('.pill')].find((p) => p.textContent.startsWith('🍽️')), yOrig = yEl?.textContent;
  const set = (x) => {
    bar.querySelectorAll('button').forEach((o) => o.setAttribute('aria-pressed', +o.dataset.x === x));
    for (const [s, f, t] of qs) { s.textContent = x === 1 ? t : f(x); s.classList.toggle('sc', x !== 1); }
    if (yEl) yEl.textContent = yOrig.replace(/\d+(?:\.\d+)?/, (a) => +(a * x).toFixed(1));
  };
  bar.onclick = (e) => { const b = e.target.closest('[data-x]'); if (b) { inp.value = ''; inp.classList.remove('bad'); set(+b.dataset.x); } };
  inp.oninput = () => {
    const x = parseFloat(inp.value), ok = x >= .3 && x <= 20;
    inp.classList.toggle('bad', !!inp.value && !ok); set(ok ? x : 1);
  };
}
function setupScale(body, r) {
  if (r.perkg) return setupPerKg(body, r);
  const lis = [...body.querySelectorAll('ul.ingredients li')];
  let n = 0;
  for (const li of lis) {
    const w = document.createTreeWalker(li, NodeFilter.SHOW_TEXT); let tn;
    while ((tn = w.nextNode()) && !tn.nodeValue.trim());
    if (!tn) continue;
    // אחרי "קמח:" או בתחילת השורה
    const m = tn.nodeValue.match(QRE); if (!m) continue;
    const span = document.createElement('span'); span.className = 'q';
    span.dataset.a = numOf(m[2]); if (m[4]) { span.dataset.b = numOf(m[4]); span.dataset.sep = m[3]; }
    span.dataset.o = m[2] + (m[4] ? m[3] + m[4] : '');
    span.textContent = span.dataset.o;
    const rest = tn.nodeValue.slice(m[0].length);
    tn.nodeValue = m[1]; tn.after(span);
    // כמות משנית בסוגריים: "(350 גרם)"
    const frag = document.createDocumentFragment(); let last = 0, mm; const re2 = /(\(\s*כ?-?)(\d+(?:[.,]\d+)?)(?=\s*(?:גרם|ג'|גר'|מ"ל|מ״ל|ק"ג|ק״ג|ליטר))/g;
    while ((mm = re2.exec(rest))) { frag.append(rest.slice(last, mm.index) + mm[1]); const s2 = document.createElement('span'); s2.className = 'q'; s2.dataset.a = numOf(mm[2]); s2.dataset.o = mm[2]; s2.textContent = mm[2]; frag.append(s2); last = mm.index + mm[0].length; }
    frag.append(rest.slice(last)); span.after(frag);
    n++;
  }
  if (n < 2) return;
  const bar = document.createElement('div'); bar.className = 'scale';
  bar.innerHTML = `<span>כמות:</span>${[.5, 1, 2, 3].map((x) => `<button type="button" data-x="${x}" aria-pressed="${x === 1}">${x === .5 ? '½' : '×' + x}</button>`).join('')}`;
  const h = body.querySelector('h2#ing') || body.querySelector('h3#ing') || body.querySelector('ul.ingredients');
  h.tagName === 'UL' ? h.before(bar) : h.after(bar);
  const yEl = [...$app.querySelectorAll('.pill')].find((p) => p.textContent.startsWith('🍽️'));
  const yOrig = yEl?.textContent;
  bar.onclick = (e) => {
    const b = e.target.closest('[data-x]'); if (!b) return;
    const x = +b.dataset.x;
    bar.querySelectorAll('button').forEach((o) => o.setAttribute('aria-pressed', o === b));
    body.querySelectorAll('.q').forEach((s) => {
      s.textContent = x === 1 ? s.dataset.o : fmtNum(s.dataset.a * x) + (s.dataset.b ? s.dataset.sep + fmtNum(s.dataset.b * x) : '');
      s.classList.toggle('sc', x !== 1);
    });
    if (yEl) yEl.textContent = x === 1 ? yOrig : yOrig.replace(/(\d+(?:[.,]\d+)?)(?:\s*[-–]\s*(\d+))?/, (all, a, c) => fmtNum(a * x) + (c ? '–' + fmtNum(c * x) : ''));
    if (x !== 1) toast(x === .5 ? 'הכמויות חולקו בחצי' : `הכמויות הוכפלו פי ${x}`);
  };
}

// מצב בישול: שלב אחד בכל פעם, טקסט גדול, מסך דלוק, והחומרים שהשלב צריך
const UNITS = /^(גרם|ג'|גר'|ק"ג|קילו|ק״ג|כוסות|כוס|כפות|כף|כפיות|כפית|מ"ל|מ״ל|ליטר|יחידות|יחידה|שיני|שן|חבילות|חבילה|קופסאות|קופסה|קורט|חופן|ענפי|ענף|פרוסות|גביע|גביעים|שקית|קרטון|חצי|רבע)$/;
function ingKey(t) {
  const words = t.replace(/\(.*?\)/g, ' ').split(/[,:]|\s[–-]\s/)[0].replace(/[\d½¼¾⅓⅔⅛.\/\-]+/g, ' ').trim().split(/\s+/);
  while (words.length && UNITS.test(words[0])) words.shift();
  return words.slice(0, 2).join(' ');
}
async function cookMode(r, body) {
  // כותרת המשנה של שלב, והמתכון שהוא שייך אליו (בקובץ עם כמה מתכונים)
  const secOf = (el) => { for (let e = el; e; e = e.previousElementSibling) if (e.tagName === 'H2') return e.classList.contains('h-sec') ? (e.textContent.slice((e.querySelector('.hi')?.textContent || '').length)).trim() : ''; return ''; };
  const steps = [...body.querySelectorAll('.steps li')].map((li) => {
    const ol = li.closest('ol'); let h = null;
    for (let e = ol.previousElementSibling; e; e = e.previousElementSibling) {
      if (e.tagName === 'H3') { const x = e.textContent.trim(); if (!/^((אופן ה)?הכנה|חומרים|מצרכים)$/.test(x)) h = x; break; }
      if (e.tagName === 'H2') break;
    }
    const sec = secOf(ol);
    return { html: li.innerHTML, text: li.textContent, sub: [sec, h].filter(Boolean).join(' · ') || null, sec };
  });
  if (!steps.length) return;
  const groupOf = (li) => { const p = li.closest('ul')?.previousElementSibling; return p?.classList.contains('group') ? p.textContent.trim().replace(/^ו?ל?/, '').replace(/:$/, '') : ''; };
  const ingItems = [...body.querySelectorAll('.ing-col li, #ing ~ .ingredients li')].map((li) => ({ text: li.textContent.trim(), key: ingKey(li.textContent), group: groupOf(li), sec: secOf(li.closest('ul')) }));
  const uniq = ingItems.filter((x, k, arr) => arr.findIndex((y) => y.text === x.text) === k);
  const uniqAll = ingItems.filter((x, k, arr) => arr.findIndex((y) => y.text === x.text && y.sec === x.sec) === k);
  const reEsc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const needed = (txt, sec) => {
    const t = txt.trim();
    const uniq = uniqAll.filter((x) => !sec || x.sec === sec);
    // "חומרי המלית" / שלב שמתחיל ב"בצק:" – כל המצרכים של הקבוצה
    const groups = [...new Set(uniq.map((x) => x.group).filter((g) => g && g.length >= 3))]
      .filter((g) => new RegExp(`חומרי\\s+ה?${reEsc(g)}|^${reEsc(g)}\\s*:`).test(t));
    return uniq.filter((x) => {
      if (groups.includes(x.group)) return true;
      return x.key.split(' ').filter((w) => !/^(ראש|שלם|שלמה|טרי|טריים|טרייה|גדול|גדולה|גדולים|קטן|קטנה|קטנים|בינוני|בינונית|או|של|עם|לבן|אדום)$/.test(w))
        .map((w) => (w.length >= 5 ? w.replace(/(ים|ות)$/, '') : w))
        .some((w) => w.length >= 3 && new RegExp(`(^|[\\s"'(])[והבלמש]?ה?${reEsc(w)}`).test(t));
    });
  };
  let i = 0, lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  const ov = document.createElement('div'); ov.className = 'cook';
  ov.innerHTML = `
    <header class="ck-top">
      <button class="ck-x" data-k="x" aria-label="סגירה">✕</button>
      <div class="ck-ttl"><small>מצב בישול</small><b>${esc(r.title)}</b></div>
      ${uniq.length ? '<button class="ck-ib" data-k="ing">🧺 כל המצרכים</button>' : '<span></span>'}
    </header>
    <div class="ck-dots">${steps.map((_, k) => `<i data-n="${k}"></i>`).join('')}</div>
    <main class="ck-main">
      <section class="ck-card">
        <div class="ck-head"><span class="ck-num"></span><div><div class="ck-of"></div><div class="ck-sub"></div></div></div>
        <div class="ck-step"></div>
        <div class="ck-need"></div>
      </section>
      <div class="ck-next"></div>
    </main>
    <aside class="ck-ing" hidden><div class="ck-ing-h"><b>🧺 המצרכים</b><button data-k="ing">סגירה</button></div><ul>${uniq.map((x) => `<li>${esc(x.text)}</li>`).join('')}</ul></aside>
    <nav class="ck-nav"><button data-k="prev">→ הקודם</button><button data-k="next" class="primary">הבא ←</button></nav>`;
  document.body.appendChild(ov); document.body.style.overflow = 'hidden';
  const draw = () => {
    const s = steps[i], q = (c) => ov.querySelector(c);
    q('.ck-num').textContent = i + 1;
    q('.ck-of').textContent = `שלב ${i + 1} מתוך ${steps.length}`;
    q('.ck-sub').textContent = s.sub || '';
    q('.ck-step').innerHTML = s.html;
    const need = needed(s.text, s.sec);
    q('.ck-need').innerHTML = need.length ? `<div class="ck-lbl">צריך לשלב הזה</div><div class="ck-chips">${need.map((x) => `<span>${esc(x.text)}</span>`).join('')}</div>` : '';
    const nx = steps[i + 1];
    q('.ck-next').innerHTML = nx ? `<b>אחר כך:</b> ${esc(nx.text.length > 110 ? nx.text.slice(0, 108) + '…' : nx.text)}` : '<b>זה השלב האחרון</b> · בתאבון!';
    ov.querySelectorAll('.ck-dots i').forEach((d, k) => { d.className = k < i ? 'done' : k === i ? 'on' : ''; });
    q('[data-k=prev]').disabled = i === 0;
    q('[data-k=next]').textContent = i === steps.length - 1 ? 'סיום ✓' : 'הבא ←';
    q('.ck-main').scrollTop = 0;
    q('.ck-card').classList.remove('in'); void q('.ck-card').offsetWidth; q('.ck-card').classList.add('in');
  };
  const close = () => { ov.remove(); document.body.style.overflow = ''; lock?.release().catch(() => {}); document.removeEventListener('keydown', key); };
  const go = (d) => { if (i + d >= steps.length) return close(); i = Math.max(0, i + d); draw(); };
  const key = (e) => { if (e.key === 'Escape') close(); if (e.key === 'ArrowLeft' || e.key === ' ') { e.preventDefault(); go(1); } if (e.key === 'ArrowRight') go(-1); };
  document.addEventListener('keydown', key);
  ov.addEventListener('click', (e) => {
    const tm = e.target.closest('.tm');
    if (tm) { startTimer(+tm.dataset.min, r.title.slice(0, 18) + ' · ' + tm.textContent.replace('⏱ ', '')); return; }
    const dot = e.target.closest('.ck-dots i'); if (dot) { i = +dot.dataset.n; draw(); return; }
    const k = e.target.closest('button')?.dataset.k;
    if (k === 'x') close(); else if (k === 'next') go(1); else if (k === 'prev') go(-1);
    else if (k === 'ing') { const d = ov.querySelector('.ck-ing'); d.hidden = !d.hidden; }
    else { const li = e.target.closest('.ck-ing li'); if (li) li.classList.toggle('done'); }
  });
  let x0 = null;
  ov.querySelector('.ck-main').addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  ov.querySelector('.ck-main').addEventListener('touchend', (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 60) go(dx > 0 ? 1 : -1); x0 = null; });
  draw();
}

function renderRecipe(id) {
  const r = byId(id);
  if (!r) { $app.innerHTML = layout('', '<p class="empty">המתכון לא נמצא</p>'); bindNav(); return; }
  pushRecent(id);
  document.title = r.title;
  const pills = [
    `<a class="pill" href="?c=${encodeURIComponent(r.category)}">📂 ${esc(r.category)}</a>`,
    r.sub && `<a class="pill" href="?c=${encodeURIComponent(r.category)}&u=${encodeURIComponent(r.sub)}">${subIcon(r.category, r.sub)} ${esc(r.sub)}</a>`,
    ...srcs(r).map((x) => `<a class="pill" href="?c=*&s=${encodeURIComponent(x)}">✍️ ${esc(x)}</a>`),
    ...(r.also || []).map((c) => `<a class="pill" href="?c=${encodeURIComponent(c)}">${CAT_ICON[c] || '📂'} ${esc(c)}</a>`),
    r.yield && `<span class="pill">🍽️ ${esc(r.yield)}</span>`,
    r.time && `<span class="pill">⏱️ ${esc(r.time)}</span>`,
    K_ICON[r.kosher] && `<a class="pill k-${r.kosher}" href="?c=*&k=${encodeURIComponent(r.kosher)}">${K_ICON[r.kosher]} ${r.kosher}</a>`,
    r.occ && `<a class="pill" href="?c=*&o=1">🕯️ לשבת ולאירוח</a>`,
  ].filter(Boolean);
  const hasIng = r.html.includes('id="ing"'), hasSteps = r.html.includes('class="steps"');
  $app.innerHTML = layout(r.category, `
    <article class="recipe">
      <header class="r-head">
        <h1>${esc(r.title)}</h1>
        <p class="print-meta">${[r.category, r.source && 'מאת ' + srcText(r), r.yield && r.yield, r.time && r.time, K_ICON[r.kosher] && r.kosher].filter(Boolean).map(esc).join(' · ')}</p>
        <div class="pills">${pills.join('')}${r.tags.filter((t) => t !== 'צילום').map((t) => `<a class="tag" href="?c=*&g=${encodeURIComponent(t)}">#${esc(t)}</a>`).join('')}</div>
        <div class="tools">
          ${hasSteps ? '<button data-act="cook" class="primary">👩‍🍳 מצב בישול</button>' : ''}
          <button data-act="fav" aria-pressed="${isFav(r.id)}">${isFav(r.id) ? '⭐ במועדפים' : '☆ למועדפים'}</button>
          <button data-act="share">📤 שיתוף</button>
          ${hasIng ? '<button data-act="shop">🛒 לרשימת הקניות</button>' : ''}
          <button data-act="wake" aria-pressed="false">☀️ מסך דלוק</button>
          <button data-act="print">🖨️ הדפסה</button>
          ${localStorage.getItem('edit1') && r.path ? `<a class="btn-edit" href="https://github.com/avav613/matkonim-src/edit/main/recipes/${r.path.split('/').map(encodeURIComponent).join('/')}" target="_blank" rel="noopener">✏️ עריכה</a>` : ''}
        </div>
      </header>
      ${hasIng || hasSteps || r.images.length || r.links?.length ? `<nav class="jump">${hasIng ? '<a href="#ing">🧺 מצרכים</a>' : ''}${hasSteps ? '<a href="#steps">👩‍🍳 הכנה</a>' : ''}${r.images.length ? '<a href="#orig">📷 הדף המקורי</a>' : ''}${r.links?.length ? '<a href="#src">🔗 המקור</a>' : ''}</nav>` : ''}
      <div class="body">${r.html}</div>
      ${r.links?.length ? `<h2 id="src" class="h-sec"><span class="hi">🔗</span>המקור</h2><div class="srcl">${r.links.map((u) => { const [ic, nm] = linkLabel(u); return `<a href="${esc(u)}" target="_blank" rel="noopener"><span class="ic">${ic}</span><span class="nm">${nm}</span><span class="ar">↗</span></a>`; }).join('')}</div>` : ''}
      ${r.images.length ? `<h2 id="orig" class="h-sec"><span class="hi">📷</span>הדף המקורי</h2><div class="imgs">${r.images.map(() => '<img alt="צילום המתכון" title="לחיצה להגדלה">').join('')}</div>` : ''}
      <section class="journal" aria-label="יומן בישול"></section>
      <p class="hint">טיפ: לחיצה על מצרך או על שלב מסמנת אותו כבוצע. לחיצה על ⏱ מפעילה טיימר.</p>
    </article>`);
  bindNav();
  const body = $app.querySelector('.body');
  addTimerLinks(body);
  splitIngredients(body);
  setupScale(body, r);
  $app.querySelectorAll('.imgs img').forEach((el, i) => loadImg(el, r.images[i]));
  drawJournal(r, $app.querySelector('.journal'));
  body.addEventListener('click', (e) => {
    const tm = e.target.closest('.tm');
    if (tm) { e.stopPropagation(); startTimer(+tm.dataset.min, r.title.slice(0, 18) + ' · ' + tm.textContent.replace('⏱ ', '')); return; }
    if (e.target.closest('a')) return;
    const li = e.target.closest('.ingredients li, .steps li');
    if (li) li.classList.toggle('done');
  });
  $app.querySelector('.jump')?.addEventListener('click', (e) => {
    const a = e.target.closest('a'); if (!a) return;
    e.preventDefault(); e.stopPropagation();
    document.querySelector(a.getAttribute('href'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $app.querySelector('.tools').addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.act === 'print') window.print();
    if (b.dataset.act === 'cook') cookMode(r, body);
    if (b.dataset.act === 'share') shareMenu(r, b);
    if (b.dataset.act === 'shop') {
      const items = [...body.querySelectorAll('ul.ingredients li')].map((li) => li.textContent.trim()).filter((x) => x && !/^(מלח|פלפל|מים)( ופלפל)?(\s|,|$)/.test(x));
      const v = shop.get().filter((x) => x.r !== r.id); shop.set([...v, ...items.map((t) => ({ t, r: r.id, d: false }))]);
      toast(`${items.length} מצרכים נוספו לרשימת הקניות 🛒`);
      const n = $app.querySelector('.side [data-c="🛒"] .n'); if (n) n.textContent = shop.get().filter((x) => !x.d).length;
    }
    if (b.dataset.act === 'fav') { const on = toggleFav(r.id); b.setAttribute('aria-pressed', on); b.textContent = on ? '⭐ במועדפים' : '☆ למועדפים'; toast(on ? 'נוסף למועדפים' : 'הוסר מהמועדפים'); }
    if (b.dataset.act === 'wake') {
      try {
        if (wakeLock) { await wakeLock.release(); wakeLock = null; b.setAttribute('aria-pressed', 'false'); }
        else { wakeLock = await navigator.wakeLock.request('screen'); b.setAttribute('aria-pressed', 'true'); wakeLock.addEventListener('release', () => { wakeLock = null; b.setAttribute('aria-pressed', 'false'); }); }
      } catch { toast('המכשיר לא תומך במסך דלוק'); }
    }
  });
  window.scrollTo(0, 0);
}

function drawJournal(r, box) {
  const j = jr.get(r.id);
  const last = j.d[j.d.length - 1];
  box.innerHTML = `<h2 class="h-notes"><span class="hi">📝</span>היומן שלי</h2>
    <div class="jr-row">
      <button class="jr-cook" type="button">🍳 בישלתי היום</button>
      <span class="jr-meta">${j.d.length ? `בושל ${j.d.length === 1 ? 'פעם אחת' : j.d.length + ' פעמים'} · לאחרונה ${fmtDate(last)} <button class="jr-undo" type="button" title="ביטול הרישום האחרון">↶</button>` : 'עוד לא סימנתם שבישלתם את זה'}</span>
    </div>
    <div class="jr-row"><span class="jr-lbl">כמה טעים?</span><span class="jr-stars">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-s="${n}" aria-pressed="${n <= j.s}" aria-label="${n} כוכבים">★</button>`).join('')}</span></div>
    <label class="jr-lbl" for="jr-n">פעם הבאה…</label>
    <textarea id="jr-n" rows="2" placeholder="למשל: פחות מלח, להכפיל את הרוטב, 10 דקות פחות בתנור">${esc(j.n)}</textarea>
    <p class="jr-hint">נשמר במכשיר הזה בלבד. רוצים שזה ייכנס למתכון עצמו? שלחו לי.</p>`;
  const save = (v) => { jr.set(r.id, v); };
  box.querySelector('.jr-cook').onclick = () => { const v = jr.get(r.id); const today = new Date().toLocaleDateString('sv'); if (v.d[v.d.length - 1] !== today) v.d.push(today); save(v); drawJournal(r, box); toast('נרשם ביומן 🍳'); };
  box.querySelector('.jr-undo')?.addEventListener('click', () => { const v = jr.get(r.id); v.d.pop(); save(v); drawJournal(r, box); });
  box.querySelector('.jr-stars').onclick = (e) => { const b = e.target.closest('[data-s]'); if (!b) return; const v = jr.get(r.id); v.s = v.s === +b.dataset.s ? 0 : +b.dataset.s; save(v); drawJournal(r, box); };
  const ta = box.querySelector('textarea'); let tmo;
  ta.oninput = () => { clearTimeout(tmo); tmo = setTimeout(() => { const v = jr.get(r.id); v.n = ta.value.trim(); save(v); }, 400); };
}

// טקסט מתכון מעוצב לווטסאפ: *מודגש*, • רשימות, מספור
function waText(r) {
  const div = document.createElement('div'); div.innerHTML = r.html;
  const out = [`*${shortTitle(r)}*`];
  const meta = [r.yield && `🍽️ ${r.yield}`, r.time && `⏱️ ${r.time}`, r.source && `✍️ ${srcText(r)}`].filter(Boolean);
  if (meta.length) out.push(meta.join(' · '));
  const clean = (s) => s.replace(/\s+/g, ' ').trim();
  // הערות פנימיות (הועתק מהמחברת, הצילום המקורי למטה) לא נכנסות לשיתוף
  const internal = /[תה]ועתק מהמחברת|הצילום המקורי|הצילומים המקוריים|הצילום הראשון הוא/;
  for (const el of div.children) {
    const tag = el.tagName;
    if (internal.test(el.textContent)) continue;
    if (tag === 'H2' || tag === 'H3') out.push('', `*${clean(el.textContent.slice((el.querySelector('.hi')?.textContent || '').length))}*`);
    else if (el.classList.contains('group')) out.push(`_${clean(el.textContent)}_`);
    else if (tag === 'UL') for (const li of el.children) out.push('• ' + clean(li.textContent));
    else if (tag === 'OL') [...el.children].forEach((li, k) => out.push(`${k + 1}. ${clean(li.textContent)}`));
    else if (tag === 'BLOCKQUOTE' || el.classList.contains('tip')) out.push('💡 ' + clean(el.textContent));
    else if (tag === 'P') { const x = clean(el.textContent); if (x) out.push(x); }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}
const MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
function shareMenu(r, anchor) {
  document.querySelector('.share-pop')?.remove();
  const pop = document.createElement('div'); pop.className = 'share-pop';
  pop.innerHTML = `${MOBILE && navigator.share ? '<button data-sh="native">📤 שיתוף המתכון המלא…</button>' : ''}<button data-sh="wa">💬 המתכון המלא לווטסאפ</button><button data-sh="copy">📋 העתקת המתכון כטקסט</button><button data-sh="link">🔗 שליחת קישור למתכון</button>`;
  anchor.after(pop);
  const off = (e) => { if (!pop.contains(e.target) && e.target !== anchor) { pop.remove(); document.removeEventListener('click', off); } };
  setTimeout(() => document.addEventListener('click', off));
  pop.onclick = async (e) => {
    const k = e.target.closest('[data-sh]')?.dataset.sh; if (!k) return;
    pop.remove();
    if (k === 'link') return share(r);
    const text = waText(r);
    if (k === 'native') { try { await navigator.share({ text }); } catch (err) { if (err.name !== 'AbortError') { try { await navigator.clipboard.writeText(text); toast('המתכון הועתק'); } catch {} } } return; }
    if (k === 'wa') {
      // בנייד פותחים ישר את אפליקציית ווטסאפ באותו טאב, בלי חלון קופץ שנחסם
      if (MOBILE) { location.href = 'whatsapp://send?text=' + encodeURIComponent(text); return; }
      if (text.length < 6000) { window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank'); return; }
      try { await navigator.clipboard.writeText(text); } catch {}
      toast('המתכון ארוך מאוד, אז הועתק. הדביקו בצ׳אט שנפתח');
      window.open('https://wa.me/', '_blank'); return;
    }
    try { await navigator.clipboard.writeText(text); toast(k === 'wa' ? 'המתכון ארוך, אז הועתק. הדביקו בווטסאפ' : 'המתכון הועתק'); }
    catch { toast('לא הצלחתי להעתיק'); }
  };
}

function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.append(t); setTimeout(() => t.remove(), 2200);
}

async function share(r) {
  const url = `${location.origin}${location.pathname}?r=${r.id}#k=${KEY_B64}`;
  if (navigator.share) {
    try { await navigator.share({ title: shortTitle(r), url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(`${r.title}\n${url}`); toast('הקישור הועתק'); }
  catch { window.open('https://wa.me/?text=' + encodeURIComponent(`${r.title}\n${url}`), '_blank'); }
}

// ---------- ניתוב ----------
function route() {
  const ed = params().get('edit');
  if (ed === '1') localStorage.setItem('edit1', '1');
  if (ed === '0') localStorage.removeItem('edit1');
  if (!DATA) return;
  syncBack();
  const id = params().get('r');
  if (id) renderRecipe(id); else if (params().get('c') === '🛒') renderShop(); else if (params().get('c') === '👤') renderSources(); else if (params().get('c') === '🔪') renderCuts(); else renderHome();
}

document.addEventListener('click', (e) => {
  const ns = e.target.closest('[data-ns]');
  if (ns) { try { localStorage.setItem('nsort', ns.dataset.ns); } catch {} route(); return; }
  const ss = e.target.closest('[data-ss]');
  if (ss) { try { localStorage.setItem('ssort', ss.dataset.ss); } catch {} route(); return; }
  const cs = e.target.closest('[data-cs]');
  if (cs) { e.stopPropagation(); try { localStorage.setItem('csort', cs.dataset.cs); } catch {} route(); return; }
  const a = e.target.closest('a');
  if (!a || a.target === '_blank' || e.metaKey || e.ctrlKey) return;
  const href = a.getAttribute('href');
  if (!href || href.startsWith('#') || /^https?:/.test(href)) return;
  e.preventDefault();
  if (href === './') go('');
  else go(href.replace(/^\?/, ''));
});
window.addEventListener('popstate', route);
// כפתור חזרה קבוע: חוזר לדף הקודם באתר, ואם אין כזה, למסך הבית
function syncBack() {
  const b = document.getElementById('nav-back');
  if (b) b.hidden = !location.search;
}
document.getElementById('nav-back')?.addEventListener('click', () => {
  if (history.state && history.state.d > 0) history.back(); else go('');
});

(async function start() {
  const fromHash = takeKeyFromHash();
  const stored = (() => { try { return localStorage.getItem(KEY_STORE); } catch { return null; } })();
  if (fromHash && await tryKey(fromHash)) return route();
  if (stored && await tryKey(stored)) return route();
  if (stored) try { localStorage.removeItem(KEY_STORE); } catch {}
  showLock();
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// ---------- שמירת כל התמונות לשימוש בלי אינטרנט ----------
// כל התמונות נשמרות במטמון של ה-service worker (אותו מטמון שהוא קורא ממנו). אוטומטית רק ב-Wi-Fi.
function offlSet(msg) { OFFL.msg = msg; const el = document.getElementById('offl-st'); if (el) el.textContent = msg; }
async function offlineAll(manual) {
  if (OFFL.busy || !DATA || !('caches' in window)) return;
  OFFL.busy = true;
  try {
    const c = await caches.open('mk-v1');
    const ids = [...new Set(DATA.recipes.flatMap((r) => (r.images || []).map((i) => i.id)))];
    const have = new Set((await c.keys()).map((q) => q.url.split('/i/')[1]).filter(Boolean));
    const todo = ids.filter((id) => !have.has(id));
    let done = ids.length - todo.length, fail = 0;
    for (const id of todo) {
      try { const res = await fetch('i/' + id); if (res.ok) { await c.put(new URL('i/' + id, location.href).href, res); done++; } else fail++; } catch { fail++; }
      if (manual || done % 10 === 0) offlSet(`שומר תמונות… ${done} מתוך ${ids.length}`);
    }
    for (const f of ['./', 'index.html', 'style.css', 'app.js', 'data.bin', 'lock.json', 'manifest.json', 'icon-192.png']) { try { await c.add(f); } catch {} }
    offlSet(fail ? `נשמרו ${done} מתוך ${ids.length} תמונות. אפשר ללחוץ שוב כדי להשלים.` : `✓ הכל שמור: ${DATA.recipes.length} מתכונים ו-${ids.length} תמונות זמינים גם בלי אינטרנט.`);
    try { localStorage.setItem('offl', DATA.built || '1'); } catch {}
  } finally { OFFL.busy = false; }
}
document.addEventListener('click', (e) => { if (e.target.closest('#offl-btn')) { offlSet('מתחיל לשמור…'); offlineAll(true); } });
setTimeout(() => {
  const con = navigator.connection;
  const wifi = con && (con.type === 'wifi' || con.type === 'ethernet') && !con.saveData;
  const desktop = !con?.type && !/Android|iPhone|iPad/i.test(navigator.userAgent);
  let last = null; try { last = localStorage.getItem('offl'); } catch {}
  if (DATA && (wifi || desktop) && last !== (DATA.built || '1')) offlineAll(false);
}, 4000);
