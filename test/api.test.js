'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-'));
process.env.DATA_DIR = dir;
process.env.ADMIN_CODE = '246810';
process.env.MCP_TOKEN = 'test-token-123';
const { server, core } = require('../server');
const { today } = require('../lib/core');

let base;
test.before(() => new Promise(r => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
test.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function req(p, { method = 'GET', body, headers = {} } = {}) {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, json };
}
let rpcId = 0;
const mcp = (method, params) => req('/mcp/test-token-123', { method: 'POST', body: { jsonrpc: '2.0', id: ++rpcId, method, params } });
const tool = async (name, args) => (await mcp('tools/call', { name, arguments: args })).json.result;

let admin, device;

test('admin login and children setup', async () => {
  assert.equal((await req('/api/login', { method: 'POST', body: { code: '000000', admin: true } })).status, 401);
  const r = await req('/api/login', { method: 'POST', body: { code: '246810', admin: true, device: true } });
  assert.equal(r.status, 200);
  admin = { 'X-Admin': r.json.admin }; device = { 'X-Device': r.json.device };
  for (const [name, pin] of [['יוגב', '6264'], ['צורי', '1589'], ['מכבי', '']]) {
    assert.equal((await req('/api/admin/children', { method: 'POST', body: { name, pin }, headers: admin })).status, 200);
  }
});

test('screen requires pairing', async () => {
  assert.equal((await req('/api/screen/dashboard')).status, 401);
  assert.equal((await req('/api/screen/dashboard', { headers: { 'X-Device': 'nope' } })).status, 401);
  assert.equal((await req('/api/admin/state', { headers: device })).status, 401);
});

test('MCP: initialize, list tools, wrong token', async () => {
  const init = await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(init.json.result.protocolVersion, '2025-06-18');
  assert.ok(init.json.result.instructions.includes('get_family_info'));
  const notif = await req('/mcp/test-token-123', { method: 'POST', body: { jsonrpc: '2.0', method: 'notifications/initialized' } });
  assert.equal(notif.status, 202);
  const tools = (await mcp('tools/list')).json.result.tools.map(t => t.name);
  assert.deepEqual(tools.sort(), ['add_message', 'add_tasks', 'add_wallet', 'delete_tasks', 'get_balances', 'get_family_info', 'list_tasks', 'update_task'].sort());
  assert.equal((await req('/mcp/wrong', { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).status, 404);
  assert.equal((await req('/mcp/test-token-123')).status, 405);
});

test('MCP: add tasks/wallet/message and see them on the screen', async () => {
  const info = await tool('get_family_info', {});
  assert.equal(info.structuredContent.today, today());
  assert.deepEqual(info.structuredContent.children, ['יוגב', 'צורי', 'מכבי']);

  const t = await tool('add_tasks', { tasks: [
    { child: 'יוגב', text: 'חוג טניס', date: today(), time: '17:00' },
    { child: 'צורי', text: 'ש.ב. חשבון', date: today(), time: null },
    { child: 'מכבי', text: 'זינוק בעליה', date: '2099-01-06', time: '18:00' },
  ] });
  assert.equal(t.isError, undefined);
  assert.equal(t.structuredContent.added, 3);

  const bad = await tool('add_tasks', { tasks: [{ child: 'יובג', text: 'x', date: today() }] });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /שם לא מוכר/);
  const badDate = await tool('add_tasks', { tasks: [{ child: 'יוגב', text: 'x', date: '2026-02-30' }] });
  assert.equal(badDate.isError, true);

  const w = await tool('add_wallet', { entries: [{ child: 'צורי', amount: 10, note: 'שלישי' }, { child: 'צורי', amount: -3, note: 'ממתק' }] });
  assert.equal(w.structuredContent.balances['צורי'], 7);
  await tool('add_message', { text: 'יוגב, אין היום ת"ת', hours: 2 });

  const d = await req('/api/screen/dashboard', { headers: device });
  assert.equal(d.status, 200);
  assert.deepEqual(d.json.tasks.map(x => x.text), ['חוג טניס', 'ש.ב. חשבון']); // sorted by time, no future task
  assert.equal(d.json.messages[0].text, 'יוגב, אין היום ת"ת');
});

test('MCP: list, update and delete tasks', async () => {
  const l = await tool('list_tasks', { from: '2099-01-01', to: '2099-12-31' });
  const id = l.structuredContent.tasks.find(t => t.text === 'זינוק בעליה').id;
  const u = await tool('update_task', { id, time: '17:30' });
  assert.equal(u.structuredContent.updated.time, '17:30');
  assert.equal((await tool('delete_tasks', { ids: [id] })).structuredContent.deleted, 1);
});

test('child PIN shows balance, with throttling', async () => {
  assert.equal((await req('/api/screen/pin', { method: 'POST', body: { child: 'צורי', pin: '0000' }, headers: device })).json.success, false);
  const ok = await req('/api/screen/pin', { method: 'POST', body: { child: 'צורי', pin: '1589' }, headers: device });
  assert.equal(ok.json.success, true);
  assert.equal(ok.json.balance, 7);
  const nopin = await req('/api/screen/pin', { method: 'POST', body: { child: 'מכבי', pin: '1234' }, headers: device });
  assert.equal(nopin.json.success, false);
  for (let i = 0; i < 5; i++) await req('/api/screen/pin', { method: 'POST', body: { child: 'יוגב', pin: '1111' }, headers: device });
  assert.equal((await req('/api/screen/pin', { method: 'POST', body: { child: 'יוגב', pin: '6264' }, headers: device })).status, 429);
});

test('admin import and state', async () => {
  const r = await req('/api/admin/import', { method: 'POST', headers: admin, body: { data: {
    children: [{ name: 'נילי', pin: '' }],
    settings: { calendarSrc: 'https://calendar.google.com/calendar/embed?src=x' },
    tasks: [{ child: 'נילי', text: 'חוג מחול', date: '2099-01-05', time: '16:30' }],
    wallet: [{ child: 'נילי', amount: 5, note: 'פתיחה', at: '2026-05-25T12:45:36Z' }],
  } } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { children: 1, tasks: 1, wallet: 1, messages: 0 });
  const s = await req('/api/admin/state', { headers: admin });
  assert.equal(s.json.balances['נילי'], 5);
  assert.ok(s.json.mcpUrl.endsWith('/mcp/test-token-123'));
  assert.equal(s.json.devices, undefined);
  const bad = await req('/api/admin/settings', { method: 'POST', headers: admin, body: { calendarSrc: 'javascript:alert(1)' } });
  assert.equal(bad.status, 400);
});

test('screen cannot change anything', async () => {
  const id = core.db.tasks[0].id;
  assert.equal((await req('/api/screen/tasks/' + id + '/done', { method: 'POST', headers: device })).status, 404);
  assert.equal((await req('/api/admin/tasks', { method: 'POST', headers: device, body: { child: 'יוגב', text: 'x', date: today() } })).status, 401);
});

test('static files and path traversal', async () => {
  assert.equal((await req('/')).status, 200);
  assert.equal((await req('/admin.html')).status, 200);
  assert.equal((await req('/..%2fserver.js')).status, 404);
  assert.equal((await req('/../data/secrets.json')).status, 404);
});

test('data persists to disk', () => {
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'));
  assert.ok(saved.tasks.length >= 3);
  assert.equal(core.balances()['צורי'], 7);
});
