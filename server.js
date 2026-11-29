'use strict';
// Family board server – zero dependencies (Node 20+).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Store } = require('./lib/store');
const { Core, UserError, today } = require('./lib/core');
const { handleMcpBody } = require('./lib/mcp');

process.env.TZ = process.env.TZ || 'Asia/Jerusalem';

const PORT = +process.env.PORT || 3001;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');

const store = new Store(DATA_DIR);
const core = new Core(store);

// ── Secrets (admin code + connector token) ──────────────────────────────────
const secretsFile = path.join(DATA_DIR, 'secrets.json');
let secrets = fs.existsSync(secretsFile) ? JSON.parse(fs.readFileSync(secretsFile, 'utf8')) : {};
let secretsChanged = false;
if (process.env.ADMIN_CODE && process.env.ADMIN_CODE !== secrets.adminCode && !secrets.adminCode) { secrets.adminCode = process.env.ADMIN_CODE; secretsChanged = true; }
if (!secrets.adminCode) { secrets.adminCode = String(crypto.randomInt(100000, 999999)); secretsChanged = true; }
if (!secrets.mcpToken) { secrets.mcpToken = process.env.MCP_TOKEN || crypto.randomBytes(18).toString('base64url'); secretsChanged = true; }
if (secretsChanged) { fs.writeFileSync(secretsFile, JSON.stringify(secrets, null, 1), { mode: 0o600 }); }
const mcpUrl = () => `${PUBLIC_URL}/mcp/${secrets.mcpToken}`;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const safeEq = (a, b) => { a = Buffer.from(String(a)); b = Buffer.from(String(b)); return a.length === b.length && crypto.timingSafeEqual(a, b); };

// Admin sessions live in memory (re-login after a restart is fine).
const adminSessions = new Map(); // token -> expiry
const ADMIN_TTL = 2 * 3600e3;

// Brute-force protection for codes and PINs.
const failures = new Map(); // key -> {n, until}
function throttled(key) { const f = failures.get(key); return f && f.until > Date.now(); }
function fail(key) {
  const f = failures.get(key) || { n: 0, until: 0 };
  f.n++; if (f.n >= 5) { f.until = Date.now() + Math.min(60e3 * 2 ** (f.n - 5), 3600e3); }
  failures.set(key, f);
}
function succeed(key) { failures.delete(key); }

// ── HTTP helpers ─────────────────────────────────────────────────────────────
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function send(res, status, body, headers = {}) {
  const isObj = body !== null && typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, { 'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 5e6) { reject(new UserError('בקשה גדולה מדי')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new UserError('JSON לא תקין')); }
    });
    req.on('error', reject);
  });
}

function clientIp(req) { return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress; }

function isDevice(req) {
  const t = req.headers['x-device'];
  return !!t && store.data.devices.includes(sha(t));
}
function isAdmin(req) {
  const t = req.headers['x-admin'];
  const exp = t && adminSessions.get(sha(t));
  if (!exp || exp < Date.now()) return false;
  adminSessions.set(sha(t), Date.now() + ADMIN_TTL);
  return true;
}

function serveStatic(req, res, pathname) {
  if (pathname === '/') pathname = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, pathname));
  if (!file.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, 'Not found');
  const ext = path.extname(file);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' || pathname === '/sw.js' ? 'no-cache' : 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  fs.createReadStream(file).pipe(res);
}

// ── Routes ───────────────────────────────────────────────────────────────────
async function route(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const m = req.method;

  // Claude connector (MCP) – the secret token in the path is the credential.
  if (p.startsWith('/mcp/')) {
    const token = p.slice(5).replace(/\/$/, '');
    if (!safeEq(token, secrets.mcpToken)) return send(res, 404, 'Not found');
    if (m === 'POST') {
      const out = handleMcpBody(core, await readBody(req));
      if (out === null) { res.writeHead(202); return res.end(); }
      return send(res, 200, out);
    }
    if (m === 'DELETE') { res.writeHead(200); return res.end(); }
    return send(res, 405, 'Method not allowed', { Allow: 'POST' });
  }

  if (!p.startsWith('/api/')) {
    if (m !== 'GET' && m !== 'HEAD') return send(res, 405, 'Method not allowed');
    return serveStatic(req, res, p);
  }

  const ip = clientIp(req);
  const body = (m === 'POST' || m === 'PATCH') ? await readBody(req) : {};

  // ── Login (device pairing / admin) ──
  if (p === '/api/login' && m === 'POST') {
    if (throttled('code:' + ip)) return send(res, 429, { error: 'יותר מדי ניסיונות. נסה שוב מאוחר יותר.' });
    if (!safeEq(String(body.code || '').trim(), secrets.adminCode)) { fail('code:' + ip); return send(res, 401, { error: 'קוד שגוי' }); }
    succeed('code:' + ip);
    const resp = {};
    if (body.device) {
      const t = crypto.randomBytes(24).toString('base64url');
      store.data.devices.push(sha(t)); store.save();
      resp.device = t;
    }
    if (body.admin) {
      const t = crypto.randomBytes(24).toString('base64url');
      adminSessions.set(sha(t), Date.now() + ADMIN_TTL);
      resp.admin = t;
    }
    return send(res, 200, resp);
  }

  if (p === '/api/health') return send(res, 200, { ok: true, today: today() });

  // ── Wall screen ──
  if (p.startsWith('/api/screen/')) {
    if (!isDevice(req) && !isAdmin(req)) return send(res, 401, { error: 'not_paired' });

    if (p === '/api/screen/dashboard' && m === 'GET') {
      return send(res, 200, {
        familyName: store.data.settings.familyName,
        calendarSrc: store.data.settings.calendarSrc,
        today: today(),
        children: store.data.children.map(c => ({ name: c.name, photo: c.photo || '' })),
        tasks: core.tasksForToday().map(t => ({ id: t.id, child: t.child, text: t.text, time: t.time })),
        messages: core.activeMessages().map(x => ({ id: x.id, text: x.text })),
      });
    }
    if (p === '/api/screen/pin' && m === 'POST') {
      const key = 'pin:' + ip + ':' + body.child;
      if (throttled(key)) return send(res, 429, { success: false, error: 'יותר מדי ניסיונות, נסה שוב בעוד כמה דקות' });
      const r = core.checkPin(String(body.child || ''), String(body.pin || ''));
      if (r.success) succeed(key); else fail(key);
      return send(res, 200, r);
    }
    const done = p.match(/^\/api\/screen\/tasks\/([\w-]+)\/done$/);
    if (done && m === 'POST') return send(res, 200, { task: core.updateTask(done[1], { done: body.done !== false }) });
    return send(res, 404, { error: 'not_found' });
  }

  // ── Admin ──
  if (p.startsWith('/api/admin/')) {
    if (!isAdmin(req)) return send(res, 401, { error: 'not_admin' });
    const seg = p.slice('/api/admin/'.length).split('/').map(decodeURIComponent);

    if (seg[0] === 'state' && m === 'GET') {
      const { devices, ...rest } = store.data;
      return send(res, 200, { ...rest, balances: core.balances(), today: today(), pairedDevices: devices.length, mcpUrl: mcpUrl() });
    }
    if (seg[0] === 'settings' && m === 'POST') {
      if (typeof body.familyName === 'string') store.data.settings.familyName = body.familyName.trim().slice(0, 60);
      if (typeof body.calendarSrc === 'string') {
        const src = body.calendarSrc.trim();
        if (src && !/^https:\/\/calendar\.google\.com\//.test(src)) throw new UserError('כתובת לוח שנה חייבת להתחיל ב-https://calendar.google.com/');
        store.data.settings.calendarSrc = src;
      }
      store.save();
      return send(res, 200, store.data.settings);
    }
    if (seg[0] === 'admin-code' && m === 'POST') {
      const c = String(body.code || '').trim();
      if (!/^\d{4,10}$/.test(c)) throw new UserError('קוד מנהל: 4 עד 10 ספרות');
      secrets.adminCode = c; fs.writeFileSync(secretsFile, JSON.stringify(secrets, null, 1), { mode: 0o600 });
      return send(res, 200, { ok: true });
    }
    if (seg[0] === 'devices' && seg[1] === 'revoke' && m === 'POST') { store.data.devices = []; store.save(); return send(res, 200, { ok: true }); }
    if (seg[0] === 'children') {
      if (m === 'POST') return send(res, 200, core.upsertChild(body));
      if (m === 'DELETE' && seg[1]) { core.removeChild(seg[1]); return send(res, 200, { ok: true }); }
    }
    if (seg[0] === 'tasks') {
      if (m === 'POST') return send(res, 200, { added: core.addTasks(body.tasks || [body]) });
      if (m === 'PATCH' && seg[1]) return send(res, 200, core.updateTask(seg[1], body));
      if (m === 'DELETE' && seg[1]) return send(res, 200, { deleted: core.deleteTasks([seg[1]]) });
    }
    if (seg[0] === 'wallet') {
      if (m === 'POST') return send(res, 200, { added: core.addWallet(body.entries || [body]) });
      if (m === 'DELETE' && seg[1]) return send(res, 200, { deleted: core.deleteWallet(seg[1]) });
    }
    if (seg[0] === 'messages') {
      if (m === 'POST') return send(res, 200, core.addMessage(body));
      if (m === 'DELETE' && seg[1]) { core.deleteMessage(seg[1]); return send(res, 200, { ok: true }); }
    }
    if (seg[0] === 'import' && m === 'POST') return send(res, 200, core.importAll(body.data || body, { replace: !!body.replace }));
    return send(res, 404, { error: 'not_found' });
  }

  return send(res, 404, { error: 'not_found' });
}

const server = http.createServer((req, res) => {
  route(req, res).catch(err => {
    if (err instanceof UserError) return send(res, 400, { error: err.message });
    console.error(err);
    send(res, 500, { error: 'שגיאת שרת' });
  });
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`Family board on ${PUBLIC_URL}  (port ${PORT}, data in ${DATA_DIR})`);
    if (secretsChanged) {
      console.log('──────────────────────────────────────────────');
      console.log(`קוד מנהל: ${secrets.adminCode}`);
      console.log(`כתובת המחבר ל-Claude: ${mcpUrl()}`);
      console.log('──────────────────────────────────────────────');
    }
  });
}

module.exports = { server, core, store, secrets, mcpUrl };
