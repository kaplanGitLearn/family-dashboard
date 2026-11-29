'use strict';
const KEY = 'family-board-admin';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WD = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
let state = null;

function token() { try { return sessionStorage.getItem(KEY); } catch { return null; } }

async function api(path, method = 'GET', body) {
  const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json', 'X-Admin': token() || '' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.error === 'not_admin') { showLogin(); throw new Error('צריך להתחבר מחדש'); }
  if (!res.ok) throw new Error(data.error || 'שגיאה');
  return data;
}

function toast(msg, ok = true) {
  const t = $('toast');
  t.textContent = msg;
  t.className = `fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-5 py-3 rounded-lg shadow-lg font-semibold ${ok ? 'bg-emerald-600' : 'bg-red-600'} text-white`;
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), 2500);
}
const run = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, false); } };

function showLogin() { $('app').classList.add('hidden'); $('login').classList.remove('hidden'); $('login-code').focus(); }

const login = run(async () => {
  const res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: $('login-code').value.trim(), admin: true }) });
  const d = await res.json();
  if (!res.ok) { $('login-error').textContent = d.error; $('login-error').classList.remove('hidden'); return; }
  try { sessionStorage.setItem(KEY, d.admin); } catch {}
  $('login').classList.add('hidden');
  await load();
});

async function load() {
  state = await api('/api/admin/state');
  $('app').classList.remove('hidden');
  render();
}

function fmtDate(d) {
  if (!d) return 'ללא תאריך';
  const [y, m, day] = d.split('-');
  return `${WD[new Date(d + 'T12:00:00Z').getUTCDay()]} ${+day}/${+m}/${y.slice(2)}`;
}

function render() {
  const names = state.children.map(c => c.name);
  document.querySelectorAll('.child-select').forEach(s => { const v = s.value; s.innerHTML = names.map(n => `<option>${esc(n)}</option>`).join(''); if (names.includes(v)) s.value = v; });
  document.querySelectorAll('.child-select-all').forEach(s => { const v = s.value; s.innerHTML = '<option value="">כולם</option>' + names.map(n => `<option>${esc(n)}</option>`).join(''); s.value = v; });
  if (!$('t-date').value) $('t-date').value = state.today;
  renderTasks(); renderWallet(); renderMessages(); renderChildren();
  $('mcp-url').textContent = state.mcpUrl;
  $('s-family').value = state.settings.familyName || '';
  $('s-calendar').value = state.settings.calendarSrc || '';
  $('s-devices').textContent = `מסכים מחוברים: ${state.pairedDevices}`;
}

function renderTasks() {
  const child = $('t-filter-child').value, range = $('t-filter-range').value, t0 = state.today;
  let list = state.tasks.filter(t => !child || t.child === child);
  if (range === 'upcoming') list = list.filter(t => !t.date || t.date >= t0);
  if (range === 'past') list = list.filter(t => t.date && t.date < t0);
  list.sort((a, b) => (a.date || '0').localeCompare(b.date || '0') || (a.time || '99').localeCompare(b.time || '99'));
  if (range === 'past') list.reverse();
  $('tasks-list').innerHTML = list.slice(0, 300).map(t => `
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 ${t.done ? 'opacity-50' : ''}">
      <span class="text-xs text-slate-400 w-24 shrink-0 tabular-nums">${esc(fmtDate(t.date))}</span>
      <span class="text-xs text-slate-400 w-12 shrink-0 tabular-nums">${esc(t.time || '')}</span>
      <span class="text-sm font-semibold w-16 shrink-0">${esc(t.child)}</span>
      <span class="text-sm flex-1 min-w-[8rem] ${t.done ? 'line-through' : ''}">${esc(t.text)}</span>
      <button class="btn btn-ghost !py-1 !px-2 text-xs" data-done="${esc(t.id)}" data-val="${t.done ? '0' : '1'}">${t.done ? 'בטל סימון' : '✓ בוצע'}</button>
      <button class="btn btn-danger !py-1 !px-2 text-xs" data-del-task="${esc(t.id)}">מחיקה</button>
    </div>`).join('') || '<p class="text-sm text-slate-500 py-4 text-center">אין משימות</p>';
}

function renderWallet() {
  $('balances').innerHTML = Object.entries(state.balances).map(([n, b]) => `
    <div class="bg-slate-900 rounded-xl p-3 text-center"><p class="text-sm text-slate-400">${esc(n)}</p>
    <p class="text-xl font-bold tabular-nums ${b > 0 ? 'text-emerald-400' : b < 0 ? 'text-red-400' : 'text-slate-400'}">₪${Number(b).toLocaleString('he-IL')}</p></div>`).join('');
  const child = $('w-filter-child').value;
  const list = state.wallet.filter(w => !child || w.child === child).slice().reverse().slice(0, 200);
  $('wallet-list').innerHTML = list.map(w => `
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
      <span class="text-xs text-slate-400 w-20 shrink-0 tabular-nums">${esc(new Date(w.at).toLocaleDateString('he-IL'))}</span>
      <span class="text-sm font-semibold w-16 shrink-0">${esc(w.child)}</span>
      <span class="text-sm font-bold tabular-nums w-20 shrink-0 ${w.amount > 0 ? 'text-emerald-400' : 'text-red-400'}">${w.amount > 0 ? '+' : ''}${esc(w.amount)}</span>
      <span class="text-sm flex-1 min-w-[6rem]">${esc(w.note)}</span>
      <button class="btn btn-danger !py-1 !px-2 text-xs" data-del-wallet="${esc(w.id)}">מחיקה</button>
    </div>`).join('') || '<p class="text-sm text-slate-500 py-4 text-center">אין תנועות</p>';
}

function renderMessages() {
  const now = Date.now();
  $('messages-list').innerHTML = state.messages.slice().reverse().slice(0, 50).map(m => {
    const active = new Date(m.at).getTime() + m.hours * 3600e3 > now;
    return `<div class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 ${active ? '' : 'opacity-50'}">
      <span class="text-xs w-16 shrink-0 ${active ? 'text-emerald-400' : 'text-slate-500'}">${active ? 'מוצגת' : 'הסתיימה'}</span>
      <span class="text-sm flex-1">${esc(m.text)}</span>
      <span class="text-xs text-slate-400">${esc(new Date(m.at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }))} · ${esc(m.hours)} ש׳</span>
      <button class="btn btn-danger !py-1 !px-2 text-xs" data-del-msg="${esc(m.id)}">מחיקה</button></div>`;
  }).join('') || '<p class="text-sm text-slate-500 py-4 text-center">אין הודעות</p>';
}

function renderChildren() {
  $('children-list').innerHTML = state.children.map((c, i) => `
    <div class="grid grid-cols-1 md:grid-cols-5 gap-2 items-center">
      <span class="font-semibold">${esc(c.name)}</span>
      <input class="field" inputmode="numeric" maxlength="4" value="${esc(c.pin)}" data-pin="${i}" placeholder="קוד">
      <input class="field md:col-span-2" dir="ltr" value="${esc(c.photo)}" data-photo="${i}" placeholder="https://...">
      <div class="flex gap-2"><button class="btn btn-ghost flex-1" data-save-child="${i}">שמירה</button><button class="btn btn-danger" data-del-child="${i}">הסרה</button></div>
    </div>`).join('');
}

// ── Actions ─────────────────────────────────────────────────────────────
const addTask = run(async () => {
  const base = { child: $('t-child').value, text: $('t-text').value, date: $('t-date').value || null, time: $('t-time').value || null };
  const tasks = [base];
  if ($('t-repeat').checked) {
    if (!base.date || !$('t-until').value) throw new Error('לחזרה שבועית צריך תאריך התחלה ותאריך סיום');
    for (let d = new Date(base.date + 'T12:00:00Z'); ;) {
      d.setUTCDate(d.getUTCDate() + 7);
      const s = d.toISOString().slice(0, 10);
      if (s > $('t-until').value || tasks.length > 60) break;
      tasks.push({ ...base, date: s });
    }
  }
  await api('/api/admin/tasks', 'POST', { tasks });
  $('t-text').value = '';
  toast(`נוספו ${tasks.length} משימות`);
  await load();
});

const addWallet = run(async () => {
  await api('/api/admin/wallet', 'POST', { child: $('w-child').value, amount: Number($('w-amount').value), note: $('w-note').value });
  $('w-amount').value = ''; $('w-note').value = '';
  toast('נוסף'); await load();
});

const addMessage = run(async () => {
  await api('/api/admin/messages', 'POST', { text: $('m-text').value, hours: Number($('m-hours').value) || 12 });
  $('m-text').value = ''; toast('ההודעה מוצגת'); await load();
});

const saveChild = run(async () => {
  await api('/api/admin/children', 'POST', { name: $('c-name').value, pin: $('c-pin').value, photo: $('c-photo').value });
  $('c-name').value = $('c-pin').value = $('c-photo').value = '';
  toast('נשמר'); await load();
});

const saveSettings = run(async () => {
  await api('/api/admin/settings', 'POST', { familyName: $('s-family').value, calendarSrc: $('s-calendar').value });
  toast('נשמר'); await load();
});

const changeCode = run(async () => {
  await api('/api/admin/admin-code', 'POST', { code: $('s-code').value });
  $('s-code').value = ''; toast('קוד המנהל עודכן');
});

const revokeDevices = run(async () => {
  if (!confirm('לנתק את כל המסכים? כל מסך יצטרך להזין שוב את קוד המנהל.')) return;
  await api('/api/admin/devices/revoke', 'POST', {}); toast('כל המסכים נותקו'); await load();
});

const importFile = run(async () => {
  const f = $('s-import').files[0];
  if (!f) throw new Error('בחר קובץ');
  const data = JSON.parse(await f.text());
  const replace = $('s-replace').checked;
  if (replace && !confirm('למחוק את כל הנתונים הקיימים לפני הייבוא?')) return;
  const r = await api('/api/admin/import', 'POST', { data, replace });
  toast(`יובאו: ${r.children} ילדים, ${r.tasks} משימות, ${r.wallet} תנועות, ${r.messages} הודעות`);
  await load();
});

function copyMcp() {
  const t = $('mcp-url').textContent;
  (navigator.clipboard?.writeText(t) || Promise.reject()).then(() => toast('הועתק')).catch(() => {
    const r = document.createRange(); r.selectNodeContents($('mcp-url')); getSelection().removeAllRanges(); getSelection().addRange(r); toast('סמן והעתק ידנית', false);
  });
}

document.addEventListener('click', run(async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.tab) {
    document.querySelectorAll('.tab').forEach(s => s.classList.add('hidden'));
    $('tab-' + b.dataset.tab).classList.remove('hidden');
    document.querySelectorAll('.tab-btn').forEach(x => x.setAttribute('aria-selected', x === b ? 'true' : 'false'));
    return;
  }
  if (b.dataset.done) { await api('/api/admin/tasks/' + b.dataset.done, 'PATCH', { done: b.dataset.val === '1' }); return load(); }
  if (b.dataset.delTask) { await api('/api/admin/tasks/' + b.dataset.delTask, 'DELETE'); return load(); }
  if (b.dataset.delWallet) { if (!confirm('למחוק את התנועה?')) return; await api('/api/admin/wallet/' + b.dataset.delWallet, 'DELETE'); return load(); }
  if (b.dataset.delMsg) { await api('/api/admin/messages/' + b.dataset.delMsg, 'DELETE'); return load(); }
  if (b.dataset.saveChild) {
    const i = b.dataset.saveChild, c = state.children[i];
    await api('/api/admin/children', 'POST', { name: c.name, pin: document.querySelector(`[data-pin="${i}"]`).value, photo: document.querySelector(`[data-photo="${i}"]`).value });
    toast('נשמר'); return load();
  }
  if (b.dataset.delChild) {
    const c = state.children[b.dataset.delChild];
    if (!confirm(`להסיר את ${c.name}? (המשימות והתנועות שלו נשארות)`)) return;
    await api('/api/admin/children/' + encodeURIComponent(c.name), 'DELETE'); return load();
  }
}));

['t-filter-child', 't-filter-range'].forEach(id => $(id).addEventListener('change', renderTasks));
$('w-filter-child').addEventListener('change', renderWallet);
$('login-code').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });

document.querySelector('[data-tab="tasks"]').setAttribute('aria-selected', 'true');
if (token()) load().catch(() => showLogin()); else showLogin();
