'use strict';
// Business logic shared by the REST API (dashboard/admin) and the MCP connector (Claude).
const { Store } = require('./store');

const TZ = 'Asia/Jerusalem';

/** Today's date (YYYY-MM-DD) in Israel time. */
function today(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

class UserError extends Error {}

function normDate(s) {
  if (s === null || s === undefined || s === '') return null;
  s = String(s).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) {
    const m2 = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
    if (m2) m = [null, m2[3], m2[2], m2[1]];
  }
  if (!m) throw new UserError(`תאריך לא תקין: ${s} (צריך YYYY-MM-DD)`);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCMonth() !== +m[2] - 1) throw new UserError(`תאריך לא קיים: ${s}`);
  return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
}

function normTime(s) {
  if (s === null || s === undefined || s === '') return null;
  const m = String(s).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m || +m[1] > 23 || +m[2] > 59) throw new UserError(`שעה לא תקינה: ${s} (צריך HH:MM)`);
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

function cleanText(s, field, max = 200) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (!t) throw new UserError(`חסר ${field}`);
  return t.slice(0, max);
}

class Core {
  constructor(store) { this.store = store; }
  get db() { return this.store.data; }

  childNames() { return this.db.children.map(c => c.name); }

  checkChild(name) {
    const n = String(name ?? '').trim();
    if (!this.childNames().includes(n)) {
      throw new UserError(`שם לא מוכר: "${n}". השמות המוכרים: ${this.childNames().join(', ')}`);
    }
    return n;
  }

  // ── Children ───────────────────────────────────────────────────────────────
  upsertChild({ name, pin, photo }) {
    const n = cleanText(name, 'שם', 40);
    if (pin !== undefined && pin !== null && pin !== '' && !/^\d{4}$/.test(String(pin))) throw new UserError('קוד חייב להיות 4 ספרות');
    let c = this.db.children.find(x => x.name === n);
    if (!c) { c = { name: n, pin: '', photo: '' }; this.db.children.push(c); }
    if (pin !== undefined) c.pin = pin ? String(pin) : '';
    if (photo !== undefined) c.photo = String(photo || '');
    this.store.save();
    return c;
  }

  removeChild(name) {
    const n = this.checkChild(name);
    this.db.children = this.db.children.filter(c => c.name !== n);
    this.store.save();
  }

  // ── Tasks ──────────────────────────────────────────────────────────────────
  addTasks(items) {
    if (!Array.isArray(items) || !items.length) throw new UserError('אין משימות להוספה');
    // validate everything first, then write (all or nothing)
    const rows = items.map((it, i) => {
      try {
        return {
          id: Store.id(),
          child: this.checkChild(it.child ?? it.name),
          text: cleanText(it.text ?? it.task, 'תיאור משימה'),
          date: normDate(it.date),
          time: normTime(it.time),
          done: false,
          createdAt: new Date().toISOString(),
        };
      } catch (e) { e.message = `פריט ${i + 1}: ${e.message}`; throw e; }
    });
    this.db.tasks.push(...rows);
    this.store.save();
    return rows;
  }

  updateTask(id, patch) {
    const t = this.db.tasks.find(x => x.id === id);
    if (!t) throw new UserError('משימה לא נמצאה: ' + id);
    if ('child' in patch) t.child = this.checkChild(patch.child);
    if ('text' in patch) t.text = cleanText(patch.text, 'תיאור משימה');
    if ('date' in patch) t.date = normDate(patch.date);
    if ('time' in patch) t.time = normTime(patch.time);
    if ('done' in patch) t.done = !!patch.done;
    this.store.save();
    return t;
  }

  deleteTasks(ids) {
    const set = new Set(ids);
    const before = this.db.tasks.length;
    this.db.tasks = this.db.tasks.filter(t => !set.has(t.id));
    this.store.save();
    return before - this.db.tasks.length;
  }

  listTasks({ from, to, child, includeDone = true } = {}) {
    from = normDate(from); to = normDate(to);
    return this.db.tasks
      .filter(t => (!child || t.child === child)
        && (includeDone || !t.done)
        && (!from || (t.date && t.date >= from) || !t.date)
        && (!to || (t.date && t.date <= to) || !t.date))
      .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '99').localeCompare(b.time || '99'));
  }

  /** What the wall screen shows: today's open tasks + open undated tasks. */
  tasksForToday(now) {
    const d = today(now);
    return this.db.tasks
      .filter(t => !t.done && (t.date === d || !t.date))
      .sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
  }

  // ── Wallet ─────────────────────────────────────────────────────────────────
  addWallet(items) {
    if (!Array.isArray(items) || !items.length) throw new UserError('אין תנועות להוספה');
    const rows = items.map((it, i) => {
      try {
        const amount = Number(it.amount);
        if (!isFinite(amount) || amount === 0) throw new UserError('סכום לא תקין');
        return {
          id: Store.id(),
          child: this.checkChild(it.child ?? it.name),
          amount: Math.round(amount * 100) / 100,
          note: String(it.note ?? '').trim().slice(0, 120),
          at: it.at ? new Date(it.at).toISOString() : new Date().toISOString(),
        };
      } catch (e) { e.message = `פריט ${i + 1}: ${e.message}`; throw e; }
    });
    this.db.wallet.push(...rows);
    this.store.save();
    return rows;
  }

  deleteWallet(id) {
    const before = this.db.wallet.length;
    this.db.wallet = this.db.wallet.filter(w => w.id !== id);
    this.store.save();
    return before - this.db.wallet.length;
  }

  balances() {
    const b = {};
    this.db.children.forEach(c => { b[c.name] = 0; });
    this.db.wallet.forEach(w => { b[w.child] = Math.round(((b[w.child] || 0) + w.amount) * 100) / 100; });
    return b;
  }

  walletHistory(child, limit = 20) {
    return this.db.wallet.filter(w => !child || w.child === child).slice(-limit).reverse();
  }

  checkPin(child, pin) {
    const c = this.db.children.find(x => x.name === child);
    if (!c) return { success: false, error: 'שם לא מוכר' };
    if (!c.pin) return { success: false, error: 'לא הוגדר קוד לילד הזה' };
    if (c.pin !== String(pin).trim()) return { success: false, error: 'קוד שגוי' };
    return { success: true, balance: this.balances()[child] ?? 0, history: this.walletHistory(child, 8) };
  }

  // ── Messages ───────────────────────────────────────────────────────────────
  addMessage({ text, hours }) {
    const m = { id: Store.id(), text: cleanText(text, 'תוכן הודעה', 200), at: new Date().toISOString(), hours: Number(hours) > 0 ? Number(hours) : 12 };
    this.db.messages.push(m);
    this.store.save();
    return m;
  }

  deleteMessage(id) {
    this.db.messages = this.db.messages.filter(m => m.id !== id);
    this.store.save();
  }

  activeMessages(now = new Date()) {
    return this.db.messages.filter(m => new Date(m.at).getTime() + m.hours * 3600e3 > now.getTime());
  }

  // ── Import (one-time migration from the Google Sheet) ──────────────────────
  importAll(data, { replace = false } = {}) {
    if (replace) { this.db.children = []; this.db.tasks = []; this.db.wallet = []; this.db.messages = []; }
    (data.children || []).forEach(c => this.upsertChild(c));
    if (data.settings) Object.assign(this.db.settings, data.settings);
    const counts = { children: (data.children || []).length, tasks: 0, wallet: 0, messages: 0 };
    if (data.tasks?.length) counts.tasks = this.addTasks(data.tasks).length;
    if (data.wallet?.length) counts.wallet = this.addWallet(data.wallet).length;
    (data.messages || []).forEach(m => {
      this.db.messages.push({ id: Store.id(), text: String(m.text), at: m.at || new Date().toISOString(), hours: Number(m.hours) || 12 });
      counts.messages++;
    });
    this.store.save();
    return counts;
  }
}

module.exports = { Core, UserError, today, normDate, normTime };
