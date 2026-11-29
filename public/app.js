'use strict';
// =====================================================================
// דשבורד משפחתי – צד לקוח
// =====================================================================

const AUTO_REFRESH_MS = 2 * 60 * 1000;
const DEVICE_KEY = 'family-board-device';
let currentView = 'list', selectedChild = null;
let cachedTasks = [], childPhotos = {}, childOrder = [];
let isFetching = false, autoRefreshTimer = null, countdownTimer = null;
let calendarSrcLoaded = null;

const ACCENTS = [
  { border: 'border-indigo-500',  badge: 'bg-indigo-500/20 text-indigo-300'   },
  { border: 'border-emerald-500', badge: 'bg-emerald-500/20 text-emerald-300' },
  { border: 'border-amber-500',   badge: 'bg-amber-500/20 text-amber-300'     },
  { border: 'border-rose-500',    badge: 'bg-rose-500/20 text-rose-300'       },
  { border: 'border-violet-500',  badge: 'bg-violet-500/20 text-violet-300'   },
  { border: 'border-cyan-500',    badge: 'bg-cyan-500/20 text-cyan-300'       },
];
const childColorMap = {};

const $ = (id) => document.getElementById(id);
const showEl = (id) => $(id).classList.remove('hidden');
const hideEl = (id) => $(id).classList.add('hidden');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const getAccent = (name) => ACCENTS[childColorMap[name] ?? (childColorMap[name] = Object.keys(childColorMap).length % ACCENTS.length)];
const safeUrl = (u) => (/^https:\/\//.test(u || '') ? u : '');

function storageGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function storageSet(k, v) { try { localStorage.setItem(k, v); } catch {} }
function storageDel(k) { try { localStorage.removeItem(k); } catch {} }

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const dev = storageGet(DEVICE_KEY);
  if (dev) headers['X-Device'] = dev;
  const res = await fetch(path, { method: opts.method || 'GET', headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || ('שגיאה ' + res.status)); e.status = res.status; e.code = data.error; throw e; }
  return data;
}

// ── שעון וברכה ─────────────────────────────────────────────────────────
function updateClock() {
  const now = new Date(), h = now.getHours(), day = now.getDay();
  $('clock').textContent = now.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false });
  $('date-display').textContent = now.toLocaleDateString('he-IL', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  let emoji = '🌟', text = 'לילה טוב!';
  if ((day === 5 && h >= 16) || day === 6) { emoji = '✨'; text = 'שבת שלום!'; }
  else if (h >= 5 && h < 12) { emoji = '☀️'; text = 'בוקר טוב!'; }
  else if (h >= 12 && h < 17) { emoji = '🌤️'; text = 'צהריים טובים!'; }
  else if (h >= 17 && h < 21) { emoji = '🌙'; text = 'ערב טוב!'; }
  $('greeting-emoji').textContent = emoji;
  $('greeting-text').textContent = text;
}

function startCountdownBar() {
  clearInterval(countdownTimer);
  const bar = $('refresh-bar-fill');
  const t0 = Date.now();
  bar.style.width = '100%';
  countdownTimer = setInterval(() => {
    const frac = Math.max(0, 1 - (Date.now() - t0) / AUTO_REFRESH_MS);
    bar.style.width = (frac * 100) + '%';
    if (frac <= 0) clearInterval(countdownTimer);
  }, 1000);
}

// ── מסך 1 – רשימת ילדים ─────────────────────────────────────────────────
function photoImg(name, cls) {
  const src = safeUrl(childPhotos[name]);
  return src ? `<img src="${esc(src)}" alt="" class="${cls}" onerror="this.style.display='none'">` : '';
}

function showChildList(animate) {
  currentView = 'list'; selectedChild = null;
  showEl('header-list'); hideEl('header-detail'); hideEl('balance-section');

  $('completion-badge').textContent = `${cachedTasks.length} משימות ליום`;

  const grouped = cachedTasks.reduce((acc, t) => { (acc[t.child] = acc[t.child] || []).push(t); return acc; }, {});
  const container = $('view-list');

  // כל הילדים תמיד מוצגים (כדי שכל ילד יוכל ללחוץ על השם שלו ולראות יתרה), גם בלי משימות
  const names = [...childOrder, ...Object.keys(grouped).filter(n => !childOrder.includes(n))];
  container.innerHTML = names.map(name => `
    <div class="child-list-card w-full text-right rounded-2xl overflow-hidden bg-slate-800 border-r-4 ${getAccent(name).border} shadow-lg cursor-pointer" data-child="${esc(name)}">
      <div class="px-4 pt-3 pb-3 text-right">
        <div class="flex items-center gap-2.5 mb-3">
          ${photoImg(name, 'w-10 h-10 rounded object-cover bg-slate-700')}
          <p class="font-bold text-slate-100 text-base">${esc(name)}</p>
        </div>
        <div class="space-y-2">
          ${(grouped[name] || []).map(t => `
            <div class="flex items-center justify-between gap-3 p-2 bg-slate-700/40 rounded-lg">
              <p class="text-base text-slate-200 flex-1 text-right">${esc(t.text)}</p>
              <p class="text-slate-400 font-bold shrink-0 tabular-nums">${esc(t.time || '')}</p>
            </div>`).join('') || '<p class="text-sm text-slate-500 text-right px-2">אין משימות היום</p>'}
        </div>
      </div>
    </div>`).join('');

  hideEl('view-detail');
  if (names.length) { showEl('view-list'); hideEl('tasks-empty'); } else { hideEl('view-list'); showEl('tasks-empty'); }
  if (animate) { container.classList.add('anim-slide-left'); setTimeout(() => container.classList.remove('anim-slide-left'), 300); }
}

// ── מסך 2 – פרטי ילד ───────────────────────────────────────────────────
function showChildDetail(name) {
  currentView = 'detail'; selectedChild = name;
  const tasks = cachedTasks.filter(t => t.child === name);

  hideEl('header-list'); showEl('header-detail'); hideEl('tasks-empty');
  const ph = $('detail-photo');
  const src = safeUrl(childPhotos[name]);
  if (src) { ph.src = src; ph.style.display = ''; } else { ph.removeAttribute('src'); ph.style.display = 'none'; }
  $('detail-name').textContent = name;
  $('detail-badge').textContent = `${tasks.length} משימות`;
  $('detail-badge').className = `shrink-0 text-xs font-semibold px-2 py-0.5 rounded-full ${getAccent(name).badge}`;

  hideEl('balance-display');
  $('balance-bar').className = 'h-1';
  showEl('balance-section');

  const container = $('view-detail');
  container.innerHTML = tasks.length ? tasks.map(t => `
    <div class="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-slate-800">
      <p class="text-base text-slate-100 flex-1 text-right">${esc(t.text)}</p>
      <p class="text-slate-400 font-bold shrink-0 tabular-nums">${esc(t.time || '')}</p>
    </div>`).join('')
    : '<p class="text-center text-slate-500 text-sm py-8">אין משימות להיום 🎉</p>';

  hideEl('view-list'); showEl('view-detail');
  container.classList.add('anim-slide-right'); setTimeout(() => container.classList.remove('anim-slide-right'), 300);
  clearTimeout(window._detailTimer);
  window._detailTimer = setTimeout(() => { if (currentView === 'detail') showChildList(true); }, 90 * 1000); // חזרה אוטומטית
}

const goBack = () => showChildList(true);

$('view-list').addEventListener('click', (e) => {
  const card = e.target.closest('[data-child]');
  if (card) showChildDetail(card.dataset.child);
});

// ── טעינת נתונים ────────────────────────────────────────────────────────
function onDashboardData(data) {
  cachedTasks = data.tasks || [];
  childPhotos = {};
  childOrder = (data.children || []).map(c => c.name);
  (data.children || []).forEach(c => { childPhotos[c.name] = c.photo; getAccent(c.name); });
  cachedTasks.forEach(t => getAccent(t.child));

  $('family-name').textContent = data.familyName || 'המשפחה שלנו';
  setCalendar(data.calendarSrc);
  setMessages(data.messages || []);

  $('status-dot').className = 'w-2 h-2 rounded-full bg-emerald-400 transition-colors duration-500';
  $('last-updated').textContent = 'עודכן: ' + new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false });

  hideEl('tasks-loading'); hideEl('tasks-error');
  if (currentView === 'detail' && selectedChild) showChildDetail(selectedChild); else showChildList(false);
}

function onFetchError(err) {
  if (err.code === 'not_paired') { storageDel(DEVICE_KEY); openPairModal(); }
  hideEl('tasks-loading'); hideEl('view-list'); hideEl('tasks-empty'); showEl('tasks-error');
  $('error-message').textContent = err.status ? err.message : 'אין חיבור לשרת. מנסה שוב...';
  $('status-dot').className = 'w-2 h-2 rounded-full bg-red-400 transition-colors duration-500';
  $('completion-badge').textContent = 'שגיאה';
}

async function fetchDashboard() {
  if (isFetching) return;
  isFetching = true; $('refresh-btn').disabled = true;
  $('refresh-icon').classList.add('spinning');
  $('status-dot').className = 'w-2 h-2 rounded-full bg-slate-400 animate-pulse transition-colors duration-500';
  startCountdownBar();
  clearTimeout(autoRefreshTimer);
  autoRefreshTimer = setTimeout(fetchDashboard, AUTO_REFRESH_MS);
  try {
    onDashboardData(await api('/api/screen/dashboard'));
  } catch (err) {
    console.error(err);
    if (!cachedTasks.length || err.code === 'not_paired') onFetchError(err);
    else $('status-dot').className = 'w-2 h-2 rounded-full bg-red-400 transition-colors duration-500';
  } finally {
    isFetching = false; $('refresh-btn').disabled = false;
    $('refresh-icon').classList.remove('spinning');
  }
}

function setCalendar(src) {
  src = /^https:\/\/calendar\.google\.com\//.test(src || '') ? src : '';
  if (src === calendarSrcLoaded) return;
  calendarSrcLoaded = src;
  const frame = $('calendar-frame'), loader = $('calendar-loader');
  if (!src) { $('calendar-loader-text').textContent = 'לא הוגדר לוח שנה (מסך הניהול ← הגדרות)'; loader.style.display = ''; loader.style.opacity = '1'; return; }
  frame.onload = () => { loader.style.opacity = '0'; setTimeout(() => { loader.style.display = 'none'; }, 500); };
  frame.src = src;
}

// הודעות: פס צהוב למעלה כל זמן שההודעה בתוקף, וחלון קופץ גדול כשהודעה מופיעה בפעם הראשונה
const SEEN_KEY = 'family-board-seen-messages';
let popupQueue = [], popupTimer = null;
function setMessages(msgs) {
  if (!msgs.length) hideEl('messages-bar');
  else {
    $('messages-text').innerHTML = msgs.map(m => `<span class="msg-item">${esc(m.text)}</span>`).join('');
    showEl('messages-bar');
  }
  let seen = [];
  try { seen = JSON.parse(storageGet(SEEN_KEY) || '[]'); } catch {}
  const fresh = msgs.filter(m => !seen.includes(m.id));
  if (!fresh.length) return;
  storageSet(SEEN_KEY, JSON.stringify([...seen, ...fresh.map(m => m.id)].slice(-100)));
  popupQueue.push(...fresh.map(m => m.text));
  if ($('popup-msg').classList.contains('hidden')) nextPopup();
}
function nextPopup() {
  clearTimeout(popupTimer);
  const text = popupQueue.shift();
  if (text === undefined) return hideEl('popup-msg');
  $('popup-text').textContent = text;
  showEl('popup-msg');
  popupTimer = setTimeout(nextPopup, 60 * 1000); // נסגר לבד אחרי דקה
}
function closePopup() { nextPopup(); }

// ── PIN – יתרה של ילד ────────────────────────────────────────────────────
function openPinModal() {
  if (!selectedChild) return;
  showEl('pin-modal');
  $('pin-input').value = '';
  hideEl('pin-error');
  $('pin-input').focus();
}
function closePinModal() { hideEl('pin-modal'); $('pin-input').value = ''; hideEl('pin-error'); }

async function verifyPin() {
  if (!selectedChild) return;
  const pin = $('pin-input').value;
  const errorEl = $('pin-error');
  if (!/^\d{4}$/.test(pin)) { errorEl.textContent = 'יש להזין 4 ספרות'; showEl('pin-error'); return; }
  try {
    const r = await api('/api/screen/pin', { method: 'POST', body: { child: selectedChild, pin } });
    if (r.success) { displayBalance(r.balance); closePinModal(); }
    else { errorEl.textContent = r.error || 'קוד שגוי'; showEl('pin-error'); showToast('❌ ' + (r.error || 'קוד שגוי')); }
  } catch (e) { errorEl.textContent = e.message || 'שגיאה בבדיקה'; showEl('pin-error'); }
}

function displayBalance(balance) {
  $('balance-amount').textContent = `₪${Number(balance).toLocaleString('he-IL')}`;
  $('balance-amount').className = `text-lg font-bold tabular-nums tracking-tight ${balance > 0 ? 'text-emerald-400' : balance < 0 ? 'text-red-400' : 'text-slate-400'}`;
  $('balance-bar').className = `h-1 ${balance > 0 ? 'bg-emerald-500' : balance < 0 ? 'bg-red-500' : 'bg-slate-600'}`;
  showEl('balance-display');
  clearTimeout(window._balTimer);
  window._balTimer = setTimeout(() => { hideEl('balance-display'); $('balance-bar').className = 'h-1'; }, 20 * 1000); // מסתיר שוב אחרי 20 שניות
}

// ── חיבור הטאבלט ללוח (פעם אחת, הורה מזין את קוד המנהל) ──────────────────
// אין מהטאבלט שום גישה לניהול: הקוד רק מאשר את המכשיר לצפייה.
function openPairModal() {
  $('admin-input').value = ''; hideEl('admin-error');
  showEl('admin-modal');
  setTimeout(() => $('admin-input').focus(), 50);
}

async function submitPairCode() {
  const code = $('admin-input').value.trim();
  if (!code) return;
  try {
    const r = await api('/api/login', { method: 'POST', body: { code, device: true } });
    storageSet(DEVICE_KEY, r.device);
    hideEl('admin-modal');
    fetchDashboard();
  } catch (e) {
    $('admin-error').textContent = e.message; showEl('admin-error');
    $('admin-input').value = '';
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (!$('pin-modal').classList.contains('hidden')) verifyPin();
  else if (!$('admin-modal').classList.contains('hidden')) submitPairCode();
});

// ── Toast ───────────────────────────────────────────────────────────────
let toastTimeout;
function showToast(message, duration = 3000) {
  clearTimeout(toastTimeout);
  $('toast-message').textContent = message;
  showEl('toast');
  toastTimeout = setTimeout(() => hideEl('toast'), duration);
}

// ── מצב קיוסק: מסך מלא + מסך דולק ───────────────────────────────────────
let wakeLock = null;
async function keepAwake() {
  try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch {}
}
function goFullscreen() {
  const el = document.documentElement;
  if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
}
document.addEventListener('pointerdown', () => { goFullscreen(); keepAwake(); }, { passive: true });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { keepAwake(); fetchDashboard(); } });
document.addEventListener('contextmenu', (e) => e.preventDefault());

// ── הפעלה ───────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  updateClock(); setInterval(updateClock, 1000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (!storageGet(DEVICE_KEY)) { hideEl('tasks-loading'); openPairModal(); }
  else fetchDashboard();
  // רענון מלא פעם ביום בלילה (מקבל עדכוני גרסה)
  setInterval(() => { const n = new Date(); if (n.getHours() === 3 && n.getMinutes() === 30) location.reload(); }, 60 * 1000);
});
