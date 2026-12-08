// node test.mjs  – checks the API with an in-memory store. No network, no real data.
import assert from 'node:assert/strict';
import { randomUUID, randomBytes, generateKeyPairSync, createVerify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { handle, nextTry } from './server/api.js';

const rows = [];
const files = [];
const blobs = new Map();
let settings = {};
const store = {
  getSettings: async () => ({ ...settings }),
  getSetting: async (k) => settings[k],
  countTry: async (k, max, seconds) => (settings[k] = nextTry(settings[k], max, seconds)),
  saveSettings: async (v) => { settings = { ...settings, ...v }; },
  list: async () => rows,
  get: async (id) => rows.find((x) => x.id === id) || null,
  listFiles: async (id) => files.filter((f) => f.lead_id === id),
  saveFile: async (row, bytes) => { files.push(row); blobs.set(`${row.lead_id}/${row.doc_key}`, bytes); },
  readFile: async (id, key) => blobs.get(`${id}/${key}`),
  removeFiles: async (id, keys) => { for (const k of keys) blobs.delete(`${id}/${k}`); },
  insert: async (l) => { const r = { id: randomUUID(), status: 'new', notes: '', ...l }; rows.push(r); return r; },
  update: async (id, p) => { const r = rows.find((x) => x.id === id); return r ? Object.assign(r, p) : null; },
  remove: async (id) => { const i = rows.findIndex((x) => x.id === id); if (i >= 0) rows.splice(i, 1); },
  listUsers: async () => users,
  insertUser: async (u) => { const r = { id: randomUUID(), ...u, created_at: new Date().toISOString() }; users.push(r); return r; },
  updateUser: async (id, p) => { const r = users.find((x) => x.id === id); return r ? Object.assign(r, p) : null; },
};
const users = [];
const env = { ADMIN_PASSWORD: randomBytes(12).toString('hex'), SESSION_SECRET: randomBytes(32).toString('hex') };

let ip = 0;
async function call(path, method = 'GET', body, headers = {}, theEnv = env, theStore = store, ctx = {}) {
  const res = await handle(
    new Request(`https://x.test${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': `ip${ip++}`, ...headers },
      body: body && (typeof body === 'string' ? body : JSON.stringify(body)),
    }),
    theEnv,
    theStore,
    ctx,
  );
  return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') };
}

const loan = { type: 'loan', name: 'Test User', phone: '+91 98765-43210', city: 'Agra', state: 'उत्तर प्रदेश', amount_range: '₹10 – 25 लाख', purpose: 'व्यापार', message: 'शाम को कॉल करें', consent: true };

let r = await call('/api/lead', 'POST', { ...loan, aadhaar: '123412341234', bank: '999', fee: 3500, upi: 'x@okhdfcbank' });
assert.equal(r.status, 200);
assert.match(r.body.ref, /^SK-[0-9A-F]{8}$/);
assert.equal(rows[0].phone, '9876543210');
assert.equal(rows[0].state, 'उत्तर प्रदेश');
assert.equal(rows[0].amount_range, '₹10 – 25 लाख');
assert.equal(rows[0].details.message, 'शाम को कॉल करें');
assert.deepEqual(Object.keys(rows[0].sync).sort(), ['at', 'email', 'sheet', 'voice', 'whatsapp'], 'sync result stored');
assert.equal(rows[0].sync.sheet, 'off', 'integrations are off without settings');
for (const secret of ['123412341234', '3500', 'okhdfcbank']) assert.ok(!JSON.stringify(rows[0]).includes(secret), 'unknown fields must not be stored');

for (const bad of [{ phone: '12345' }, { name: '' }, { consent: false }, { state: 'Mars' }, { city: '' }, { amount_range: '₹1 करोड़' }, { purpose: '' }, { email: 'x@y' }]) {
  assert.equal((await call('/api/lead', 'POST', { ...loan, ...bad })).status, 400, JSON.stringify(bad));
}
const job = { type: 'job', name: 'Job Person', phone: '9876543211', city: 'Mathura', state: 'उत्तर प्रदेश', consent: true };
assert.equal((await call('/api/lead', 'POST', job)).status, 400, 'job needs a role');
assert.equal((await call('/api/lead', 'POST', { ...job, role: 'टीम लीडर' })).status, 200);
assert.equal((await call('/api/lead', 'POST', { ...loan, website: 'spam' })).status, 200);
assert.equal(rows.length, 2, 'honeypot submissions are dropped');
assert.equal((await call('/api/lead', 'POST', 'name=x', { 'content-type': 'text/plain' })).status, 415);
assert.equal((await call('/api/lead', 'POST', 'null')).status, 400);
assert.equal((await call('/api/lead', 'POST', 'x'.repeat(20000))).status, 413);

// Rate limit per address.
let last;
for (let i = 0; i < 9; i++) last = await call('/api/lead', 'POST', { ...loan, website: 'bot' }, { 'cf-connecting-ip': 'same' });
assert.equal(last.status, 429);

// Admin.
assert.equal((await call('/api/admin/leads')).status, 401);
assert.equal((await call('/api/admin/leads', 'GET', null, { cookie: 'skfs_session=9999999999.forged' })).status, 401);
assert.equal((await call('/api/admin/login', 'POST', { password: 'wrong' })).status, 401);
const login = await call('/api/admin/login', 'POST', { password: env.ADMIN_PASSWORD });
assert.equal(login.status, 200);
assert.match(login.cookie, /HttpOnly; Secure; SameSite=Strict/);
const auth = { cookie: login.cookie.split(';')[0] };

r = await call('/api/admin/leads', 'GET', null, auth);
assert.equal(r.body.leads.length, 2);
const id = rows[0].id;
assert.equal((await call(`/api/admin/leads/${id}`, 'PATCH', { status: 'contacted', notes: 'called' }, auth)).body.lead.status, 'contacted');
assert.equal((await call(`/api/admin/leads/${id}`, 'PATCH', { status: 'hacked' }, auth)).status, 400);
const edited = (await call(`/api/admin/leads/${id}`, 'PATCH', { name: 'Badla Naam', phone: '+91 98765 11111', city: 'Agra', extra: 'शिक्षा' }, auth)).body.lead;
assert.deepEqual([edited.name, edited.phone, edited.city, edited.details.purpose, edited.status], ['Badla Naam', '9876511111', 'Agra', 'शिक्षा', 'contacted']);
assert.equal((await call(`/api/admin/leads/${id}`, 'PATCH', { phone: '123' }, auth)).status, 400);
{
  const history = edited.details.history;
  assert.equal(history.length, 2, 'status+note, then the field edit');
  assert.match(history[0].text, /स्टेटस: नई → संपर्क हुआ · नोट: called/);
  assert.match(history[1].text, /मोबाइल: \d{10} → 9876511111/);
  assert.equal(history[1].by, 'admin');
  const same = (await call(`/api/admin/leads/${id}`, 'PATCH', { name: 'Badla Naam', notes: 'called' }, auth)).body.lead;
  assert.equal(same.details.history.length, 2, 'no line when nothing changed');
}
{
  const step = (body) => call(`/api/admin/leads/${id}/loan`, 'POST', body, auth);
  assert.equal((await step({ action: 'approve', amount: 1000000 })).status, 400, 'application fee comes first');
  assert.equal((await step({ action: 'app_fee', utr: '12' })).status, 400);
  assert.equal((await step({ action: 'app_fee', utr: '412345678901' })).status, 200);
  assert.equal((await step({ action: 'approve', amount: 100 })).status, 400);
  let loan = (await step({ action: 'approve', amount: 1000000 })).body.lead.details.loan;
  assert.deepEqual([loan.approved.fee, loan.approved.gst, loan.approved.total], [30000, 5400, 35400]);
  assert.equal((await step({ action: 'proc_fee', utr: '512345678901' })).body.lead.status, 'converted');
  const cancelled = (await step({ action: 'cancel', reason: 'guarantor', refund: 99999 })).body.lead;
  assert.equal(cancelled.details.loan.cancelled.refund, 9000, '30% of the processing fee, as published');
  assert.equal(cancelled.status, 'rejected');
  assert.equal((await step({ action: 'refunded', utr: '612345678901' })).status, 200);
  assert.equal((await step({ action: 'undo' })).status, 200);
  const back = (await step({ action: 'undo' })).body.lead;
  assert.deepEqual([back.status, back.details.loan.cancelled, back.details.loan.log.length], ['converted', undefined, 7]);
  assert.equal((await step({ action: 'cancel', reason: 'other' })).status, 400, 'other needs a note');
  assert.equal((await step({ action: 'cancel', reason: 'other', note: 'test', refund: 999999 })).status, 400);
  assert.equal((await call(`/api/admin/leads/${id}/loan`, 'POST', { action: 'undo' }, {})).status, 401);
}
assert.equal((await call(`/api/admin/leads/${randomUUID()}`, 'PATCH', { notes: 'x' }, auth)).status, 404);
assert.equal((await call('/api/admin/leads', 'POST', { name: 'Walk In', phone: '9876500000' }, auth)).status, 200);
assert.equal((await call(`/api/admin/leads/${id}`, 'DELETE', null, auth)).status, 200);
assert.equal(rows.length, 2);

// A changed password ends old sessions; missing setup fails closed.
assert.equal((await call('/api/admin/leads', 'GET', null, auth, { ...env, ADMIN_PASSWORD: 'another-long-one' })).status, 401);
assert.equal((await call('/api/admin/login', 'POST', { password: '' }, {}, {})).status, 503);
assert.equal((await call('/api/lead', 'POST', loan, {}, {}, null)).status, 503, 'no database -> no silent success');

// ---------- Integrations (fetch is mocked: nothing leaves this machine) ----------
const sent = [];
const sheetRows = [];
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const SHEET = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0';
const fakeFetch = async (url, opts = {}) => {
  url = String(url);
  sent.push({ url, opts });
  if (url === 'https://oauth2.googleapis.com/token') {
    // The JWT must be signed with the service account key.
    const jwt = new URLSearchParams(opts.body).get('assertion').split('.');
    const ok = createVerify('RSA-SHA256').update(`${jwt[0]}.${jwt[1]}`).verify(publicKey, Buffer.from(jwt[2], 'base64url'));
    const claims = JSON.parse(Buffer.from(jwt[1], 'base64url'));
    if (!ok || claims.iss !== 'leads@skfs.iam.gserviceaccount.com') return new Response('{"error":"invalid_grant"}', { status: 400 });
    return new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }));
  }
  if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
    if (!url.includes('1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789')) return new Response('{}', { status: 404 });
    if (opts.headers?.Authorization !== 'Bearer ya29.test') return new Response('{}', { status: 401 });
    if (url.includes('?fields=properties.title')) return new Response('{"properties":{"title":"SKFS Leads"}}');
    if (url.includes(':append')) {
      assert.match(url, /valueInputOption=RAW/);
      sheetRows.push(...JSON.parse(opts.body).values);
      return new Response('{}');
    }
    return new Response(JSON.stringify(sheetRows.length ? { values: [sheetRows.map((r) => r[0])] } : {}));
  }
  if (url.includes('broken')) return new Response('nope', { status: 500 });
  return new Response('{"ok":true}');
};
settings.sheet_url = SHEET;
const live = {
  ...env,
  GOOGLE_SA_EMAIL: 'leads@skfs.iam.gserviceaccount.com', GOOGLE_SA_PRIVATE_KEY: pem.replace(/\n/g, '\\n'),
  WHATSAPP_ENABLED: 'true', WHATSAPP_TOKEN: 'wa-token', WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_TEMPLATE: 'enquiry_received',
  VOICE_ENABLED: 'true', EXOTEL_SID: 'sid', EXOTEL_API_KEY: 'k', EXOTEL_API_TOKEN: 't', EXOTEL_CALLER_ID: '01140000000', EXOTEL_AGENT_NUMBER: '09457341290',
  EMAIL_ENABLED: 'true', RESEND_API_KEY: 're_test', EMAIL_FROM: 'Leads <leads@skfscorporate.com>', EMAIL_TO: 'info@skfscorporate.com',
};
r = await call('/api/lead', 'POST', loan, {}, live, store, { fetch: fakeFetch });
assert.equal(r.status, 200);
const saved = rows.at(-1);
assert.deepEqual([saved.sync.sheet, saved.sync.whatsapp, saved.sync.voice, saved.sync.email], ['ok', 'ok', 'ok', 'ok']);
assert.equal(sheetRows[0][0], 'क्रमांक', 'empty sheet gets a header row first');
assert.equal(sheetRows[1][0], r.body.ref, 'sheet row has the same reference as the DB row');
assert.deepEqual([sheetRows[1][3], sheetRows[1][4], sheetRows[1][6], sheetRows[1][7]], ['Test User', '9876543210', 'उत्तर प्रदेश', '₹10 – 25 लाख']);
const wa = JSON.parse(sent.find((c) => c.url.includes('graph.facebook.com')).opts.body);
assert.equal(wa.to, '919876543210');
assert.equal(wa.template.name, 'enquiry_received');
const ex = sent.find((c) => c.url.includes('exotel'));
assert.match(ex.url, /\/v1\/Accounts\/sid\/Calls\/connect\.json$/);
assert.match(ex.opts.body, /To=09876543210/);
assert.ok(sent.some((c) => c.url === 'https://api.resend.com/emails'));

// Job applications: sheet + email only, never an auto WhatsApp/call.
sent.length = 0;
await call('/api/lead', 'POST', { ...job, role: 'टीम लीडर' }, {}, live, store, { fetch: fakeFetch });
assert.equal(rows.at(-1).sync.voice, 'off');
assert.equal(rows.at(-1).sync.whatsapp, 'off');
assert.ok(!sent.some((c) => c.url.includes('exotel') || c.url.includes('facebook')));

// A failing sheet never loses the lead; admin can retry.
sent.length = 0;
settings.sheet_url = 'https://docs.google.com/spreadsheets/d/ZZZZZZZZZZZZZZZZZZZZZZZZZZZZ/edit';
r = await call('/api/lead', 'POST', loan, {}, live, store, { fetch: fakeFetch });
assert.equal(r.status, 200);
const failed = rows.at(-1);
assert.equal(failed.sync.sheet, 'failed');
const login2 = await call('/api/admin/login', 'POST', { password: env.ADMIN_PASSWORD });
const auth2 = { cookie: login2.cookie.split(';')[0] };
settings.sheet_url = SHEET;
const before = sheetRows.length;
r = await call(`/api/admin/leads/${failed.id}/sync`, 'POST', {}, auth2, live, store, { fetch: fakeFetch });
assert.equal(r.body.sync.sheet, 'ok');
assert.equal(failed.sync.sheet, 'ok');
assert.equal(sheetRows.length, before + 1);
await call(`/api/admin/leads/${failed.id}/sync`, 'POST', {}, auth2, live, store, { fetch: fakeFetch });
assert.equal(sheetRows.length, before + 1, 'retry never duplicates a sheet row');
assert.equal((await call(`/api/admin/leads/${failed.id}/sync`, 'POST', {}, {}, live, store, { fetch: fakeFetch })).status, 401);

// Background mode (waitUntil): reply first, integrations via waitUntil.
const pending = [];
r = await call('/api/lead', 'POST', loan, {}, live, store, { fetch: fakeFetch, waitUntil: (p) => pending.push(p) });
assert.equal(r.status, 200);
assert.equal(pending.length, 1);
await Promise.all(pending);
assert.equal(rows.at(-1).sync.sheet, 'ok');

// Status endpoint.
r = await call('/api/admin/status', 'GET', null, auth2, live);
assert.deepEqual(r.body.integrations, { sheet: true, whatsapp: true, voice: true, email: true });
r = await call('/api/admin/status', 'GET', null, auth2, env);
assert.deepEqual(r.body.integrations, { sheet: false, whatsapp: false, voice: false, email: false });

// Admin settings: paste the sheet link, test the connection.
assert.equal((await call('/api/admin/settings', 'PUT', { sheet_url: 'https://example.com/x' }, auth2, live)).status, 400);
r = await call('/api/admin/settings', 'PUT', { sheet_url: SHEET }, auth2, live);
assert.equal(r.body.sheet_url, SHEET);
assert.equal(r.body.service_email, 'leads@skfs.iam.gserviceaccount.com');
r = await call('/api/admin/settings/test', 'POST', {}, auth2, live, store, { fetch: fakeFetch });
assert.equal(r.body.title, 'SKFS Leads');
assert.equal((await call('/api/admin/settings/test', 'POST', {}, auth2, env, store, { fetch: fakeFetch })).status, 400, 'no service account');
assert.equal((await call('/api/admin/settings', 'GET')).status, 401);

// Live CSV feed for =IMPORTDATA: off by default, needs the long key.
assert.equal((await call('/api/sheet-feed.csv?key=x', 'GET', null, {}, env)).status, 404);
const feedEnv = { ...env, SHEET_FEED_KEY: 'f'.repeat(32) };
assert.equal((await call('/api/sheet-feed.csv?key=wrong', 'GET', null, {}, feedEnv)).status, 404);
const feed = await handle(new Request(`https://x.test/api/sheet-feed.csv?key=${'f'.repeat(32)}`), feedEnv, store);
const csv = await feed.text();
assert.equal(feed.status, 200);
assert.ok(csv.startsWith('"क्रमांक"') && csv.includes('"9876543210"'));
assert.ok(!csv.includes('okhdfcbank'));

// Turnstile on: missing token is refused, valid one passes.
const tsFetch = async (url, opts) => new Response(JSON.stringify({ success: new URLSearchParams(opts.body).get('response') === 'good' }));
assert.equal((await call('/api/lead', 'POST', loan, {}, { ...env, TURNSTILE_SECRET: 's' }, store, { fetch: tsFetch })).status, 400);
assert.equal((await call('/api/lead', 'POST', { ...loan, turnstile: 'good' }, {}, { ...env, TURNSTILE_SECRET: 's' }, store, { fetch: tsFetch })).status, 200);

console.log('All API tests passed.');

// Session check for the admin page (no 401 noise in the browser console).
{
  const r1 = await call('/api/admin/me');
  assert.equal(r1.status, 200);
  assert.equal(r1.body.signed, false);
  const lg = await call('/api/admin/login', 'POST', { password: env.ADMIN_PASSWORD });
  const r2 = await call('/api/admin/me', 'GET', null, { cookie: lg.cookie.split(';')[0] });
  assert.equal(r2.body.signed, true);
  console.log('Admin session check passed.');
}

// No login, no data: every admin route is closed, and the old one-click demo is gone.
{
  const some = rows[0].id;
  const oldDemo = { cookie: 'skfs_session=d9999999999.forged' };
  const closed = [
    ['/api/admin/leads', 'GET'], ['/api/admin/leads', 'POST'], [`/api/admin/leads/${some}`, 'PATCH'], [`/api/admin/leads/${some}`, 'DELETE'],
    [`/api/admin/leads/${some}/sync`, 'POST'], [`/api/admin/leads/${some}/loan`, 'POST'], [`/api/admin/leads/${some}/reveal`, 'POST'],
    [`/api/admin/leads/${some}/files`, 'GET'], [`/api/admin/leads/${some}/files/pan_card`, 'GET'], ['/api/admin/users', 'GET'], ['/api/admin/users', 'POST'],
    ['/api/admin/status', 'GET'], ['/api/admin/settings', 'GET'], ['/api/admin/settings', 'PUT'], ['/api/admin/settings/test', 'POST'], ['/api/admin/password', 'POST'],
  ];
  const demoEnv = { ...env, ADMIN_DEMO: 'true' };
  for (const [path, method] of closed) {
    for (const headers of [{}, oldDemo]) assert.equal((await call(path, method, method === 'GET' ? null : {}, headers, demoEnv)).status, 401, `${method} ${path}`);
  }
  assert.equal((await call('/api/admin/demo', 'POST', {}, {}, demoEnv)).status, 404);
  const meNow = (await call('/api/admin/me', 'GET', null, {}, demoEnv)).body;
  assert.deepEqual([meNow.signed, meNow.user, 'demo_login' in meNow], [false, null, false]);
  assert.equal((await call('/api/admin/leads', 'GET', null, {}, { SESSION_SECRET: env.SESSION_SECRET, ADMIN_DEMO: '1' })).status, 503, 'no password set -> closed');
  console.log('Admin closed without login: passed.');
}

// Vercel adapter: /api/* is rewritten to /api/handler?__p=*.
{
  const { POST, GET } = await import('./api/handler.js');
  process.env.ADMIN_PASSWORD = env.ADMIN_PASSWORD;
  process.env.SESSION_SECRET = env.SESSION_SECRET;
  const me = await GET(new Request('https://x.test/api/handler?__p=admin/me'));
  assert.equal(me.status, 200);
  assert.equal((await me.json()).signed, false);
  const lg = await POST(new Request('https://x.test/api/handler?__p=admin/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4' }, body: JSON.stringify({ password: env.ADMIN_PASSWORD }) }));
  assert.equal(lg.status, 200);
  assert.match(lg.headers.get('set-cookie'), /Secure; SameSite=Strict; Path=\/api\/admin/);
  console.log('Vercel adapter check passed.');
}

// Rate limit cannot be dodged by sending a fake cf-connecting-ip on Vercel.
{
  const vEnv = { ...env, VERCEL: '1' };
  const codes = [];
  for (let i = 0; i < 7; i += 1) {
    codes.push((await call('/api/admin/login', 'POST', { password: 'wrong-password' }, { 'x-real-ip': '203.0.113.9' }, vEnv)).status);
  }
  assert.ok(codes.slice(0, 4).every((c) => c === 401), codes.join());
  assert.ok(codes.slice(4).every((c) => c === 429), `5 wrong passwords lock the user, whatever the IP: ${codes.join()}`);
  console.log('Rate-limit IP check passed.');
}

// Team users: one-time password, forced change, roles, switch-off, lockout, idle logout, office IP.
{
  const uEnv = { ...env, ADMIN_USERNAME: 'boss' };
  const ck = (res) => ({ cookie: res.cookie.split(';')[0] });
  const owner = ck(await call('/api/admin/login', 'POST', { username: 'boss', password: env.ADMIN_PASSWORD }, {}, uEnv));
  let res = await call('/api/admin/users', 'POST', { username: 'pooja', name: 'Pooja', role: 'staff' }, owner, uEnv);
  assert.equal(res.status, 200);
  const temp = res.body.temp_password;
  assert.match(temp, /^[A-Za-z0-9]{12}$/);
  assert.ok(!JSON.stringify(users).includes(temp), 'password is stored only as a hash');
  assert.equal((await call('/api/admin/users', 'POST', { username: 'pooja', name: 'Again' }, owner, uEnv)).status, 400, 'no duplicate');
  assert.equal((await call('/api/admin/users', 'POST', { username: 'boss', name: 'Clash' }, owner, uEnv)).status, 400, 'owner name taken');

  // first login must change the password before anything else
  let staff = ck(await call('/api/admin/login', 'POST', { username: 'pooja', password: temp }, {}, uEnv));
  assert.equal((await call('/api/admin/leads', 'GET', null, staff, uEnv)).status, 403);
  assert.equal((await call('/api/admin/password', 'POST', { current: temp, password: 'short1' }, staff, uEnv)).status, 400);
  res = await call('/api/admin/password', 'POST', { current: temp, password: 'NayaPass2026' }, staff, uEnv);
  assert.equal(res.status, 200);
  assert.equal((await call('/api/admin/leads', 'GET', null, staff, uEnv)).status, 401, 'old session ends after the change');
  staff = ck(res);
  assert.equal((await call('/api/admin/leads', 'GET', null, staff, uEnv)).status, 200);

  // staff limits
  const someId = rows[0].id;
  assert.equal((await call(`/api/admin/leads/${someId}`, 'DELETE', null, staff, uEnv)).status, 403);
  assert.equal((await call(`/api/admin/leads/${someId}/loan`, 'POST', { action: 'undo' }, staff, uEnv)).status, 403, 'staff cannot do money steps');
  assert.equal((await call('/api/admin/users', 'GET', null, staff, uEnv)).status, 403);
  assert.equal((await call('/api/admin/settings', 'GET', null, staff, uEnv)).status, 403);
  assert.equal((await call(`/api/admin/leads/${someId}`, 'PATCH', { notes: 'staff note' }, staff, uEnv)).status, 200);

  // job steps only on job leads
  const jobLead = rows.find((l) => l.type === 'job');
  const loanLead = rows.find((l) => l.type === 'loan');
  assert.equal((await call(`/api/admin/leads/${jobLead.id}`, 'PATCH', { status: 'interview' }, staff, uEnv)).status, 200);
  assert.equal((await call(`/api/admin/leads/${loanLead.id}`, 'PATCH', { status: 'interview' }, staff, uEnv)).status, 400);
  assert.equal((await call(`/api/admin/leads/${jobLead.id}`, 'PATCH', { status: 'converted' }, staff, uEnv)).status, 400);

  // switch off ends the session; reset gives a new one-time password
  const pid = users.find((u) => u.username === 'pooja').id;
  assert.equal((await call(`/api/admin/users/${pid}`, 'PATCH', { active: false }, owner, uEnv)).status, 200);
  assert.equal((await call('/api/admin/leads', 'GET', null, staff, uEnv)).status, 401);
  assert.equal((await call('/api/admin/login', 'POST', { username: 'pooja', password: 'NayaPass2026' }, {}, uEnv)).status, 401);
  res = await call(`/api/admin/users/${pid}`, 'PATCH', { active: true, reset: true }, owner, uEnv);
  assert.ok(res.body.temp_password);
  assert.equal((await call('/api/admin/login', 'POST', { username: 'pooja', password: res.body.temp_password }, {}, uEnv)).body.user.must_change, true);

  // lockout after 5 wrong passwords from one network, even with the right one afterwards
  const from = (a) => ({ 'cf-connecting-ip': a });
  const tryLogin = (username, password, address) => call('/api/admin/login', 'POST', { username, password }, from(address), uEnv);
  for (let i = 0; i < 5; i += 1) await tryLogin('pooja', 'galat-password1', 'stranger');
  assert.equal((await tryLogin('pooja', res.body.temp_password, 'stranger')).status, 429);
  assert.equal((await tryLogin('pooja', res.body.temp_password, 'office')).status, 200, 'a stranger cannot lock the user out');

  // parallel tries are counted before the password is checked
  const burst = await Promise.all(Array.from({ length: 12 }, () => tryLogin('boss', 'galat-password1', 'burst')));
  assert.deepEqual([burst.filter((x) => x.status === 401).length, burst.filter((x) => x.status === 429).length], [4, 8]);
  assert.equal(settings['lock:boss'].n, 5, 'refused tries do not add to the shared count');

  // shared cap across networks
  for (let i = 0; i < 45; i += 1) await tryLogin('boss', 'galat-password1', `net${i}`);
  assert.equal((await tryLogin('boss', env.ADMIN_PASSWORD, 'fresh')).status, 429);
  settings['lock:boss'].since -= 16 * 60;
  assert.equal((await tryLogin('boss', env.ADMIN_PASSWORD, 'fresh')).status, 200, 'the lock ends after 15 minutes');

  // unknown usernames get the same answers but never a database row
  const unknown = [];
  for (let i = 0; i < 6; i += 1) unknown.push((await tryLogin('nobody', 'galat-password1', 'ghost')).status);
  assert.deepEqual(unknown, [401, 401, 401, 401, 429, 429]);
  assert.ok(!Object.keys(settings).some((k) => k.startsWith('lock:nobody')));

  // the owner's session version is keyed with SESSION_SECRET, not a bare hash of the password
  const version = async (e) => (await tryLogin('boss', e.ADMIN_PASSWORD, 'v')).cookie && (await call('/api/admin/login', 'POST', { username: 'boss', password: e.ADMIN_PASSWORD }, from('v'), e)).cookie.split('~')[1];
  assert.notEqual(await version(uEnv), await version({ ...uEnv, SESSION_SECRET: randomBytes(32).toString('hex') }));

  // idle timeout: the cookie lives ADMIN_IDLE_MINUTES; background refresh does not renew it
  const idleEnv = { ...uEnv, ADMIN_IDLE_MINUTES: '10' };
  const lg = await call('/api/admin/login', 'POST', { username: 'boss', password: env.ADMIN_PASSWORD }, {}, idleEnv);
  assert.match(lg.cookie, /Max-Age=600/);
  assert.equal((await call('/api/admin/leads', 'GET', null, { ...ck(lg), 'x-background': '1' }, idleEnv)).cookie, null);
  assert.match((await call('/api/admin/leads', 'GET', null, ck(lg), idleEnv)).cookie, /Max-Age=600/);

  // office IP only
  const ipEnv = { ...uEnv, ADMIN_ALLOWED_IPS: '198.51.100.7' };
  assert.equal((await call('/api/admin/me', 'GET', null, owner, ipEnv)).status, 403);
  assert.equal((await call('/api/admin/me', 'GET', null, { ...owner, 'cf-connecting-ip': '198.51.100.7' }, ipEnv)).status, 200);
  console.log('Team users, roles, lockout, idle and IP checks passed.');
}

// ---------- public forms, encryption and documents ----------
{
  const { FORM_STATES, GENDERS, FORM_PURPOSES, FORM_ROLES, FORM_AMOUNTS, uploadToken } = await import('./server/api.js');
  const { DOCS, MAX_FILE, seal, unseal, sealText, unsealText } = await import('./server/vault.js');

  // The server lists must match what the page really offers.
  const html = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
  const formJs = readFileSync(new URL('./public/form.js', import.meta.url), 'utf8');
  const options = (id) => [...new RegExp(`<select id="${id}"[^>]*>([\\s\\S]*?)</select>`).exec(html)[1].matchAll(/<option( value="([^"]*)")?>([^<]*)</g)]
    .map((m) => (m[1] ? m[2] : m[3])).filter(Boolean).map((s) => s.normalize());
  const norm = (list) => list.map((s) => s.normalize());
  for (const [id, list] of [['gender', GENDERS], ['jGender', GENDERS], ['purpose', FORM_PURPOSES], ['jProfile', FORM_ROLES], ['a', FORM_AMOUNTS]]) {
    assert.deepEqual(options(id), norm(list), `options of #${id}`);
  }
  for (const name of ['INDIA', 'DISTRICTS']) {
    const keys = [...new RegExp(`const ${name} = \\{([\\s\\S]*?)\\n\\};`).exec(formJs)[1].matchAll(/"([^"]+)":/g)].map((m) => m[1]);
    assert.deepEqual(keys, FORM_STATES, name);
  }
  assert.deepEqual([...html.matchAll(/data-key="(\w+)"/g)].map((m) => m[1]), [...Object.keys(DOCS.loan), ...Object.keys(DOCS.job)]);
  // The site takes no payment and asks for no applicant fee.
  assert.match(formJs, /PAYMENT_ENABLED: false/);
  assert.match(formJs, /UPI_ID: '',/);
  assert.doesNotMatch(html + formJs, /3,500|3500|प्रोसेसिंग फीस|आवेदन शुल्क|upi:\/\/|@ok\w+|UTR|#refund|#shulk|qr\.js/);

  // Encryption round trip, bound to the lead id.
  const kEnv = { ...env, DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64') };
  const hexEnv = { ...env, DATA_ENCRYPTION_KEY: randomBytes(32).toString('hex') };
  for (const e of [kEnv, hexEnv]) assert.equal(await unsealText(e, await sealText(e, 'ABCDE1234F', 'id1:pan'), 'id1:pan'), 'ABCDE1234F');
  const box = await seal(kEnv, new TextEncoder().encode('secret file'), 'id1:file:pan_card');
  assert.ok(!Buffer.from(box).includes('secret file'));
  assert.notDeepEqual(await seal(kEnv, new TextEncoder().encode('secret file'), 'id1:file:pan_card'), box, 'new IV every time');
  await assert.rejects(unseal(kEnv, box, 'id2:file:pan_card'), 'another lead');
  await assert.rejects(unseal(hexEnv, box, 'id1:file:pan_card'), 'another key');
  const flipped = Uint8Array.from(box);
  flipped[flipped.length - 1] ^= 1;
  await assert.rejects(unseal(kEnv, flipped, 'id1:file:pan_card'), 'tampered');

  const post = async (path, body, theEnv = kEnv, headers = {}) => {
    const res = await handle(new Request(`https://x.test${path}`, { method: 'POST', headers: { 'cf-connecting-ip': `f${ip++}`, ...headers }, body }), theEnv, store);
    return { status: res.status, body: await res.json() };
  };
  const form = (fields) => { const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.set(k, v); return fd; };
  const PAN = 'ABCDE1234F';
  const ACCOUNT = '123456789012';
  const loanForm = {
    full_name: 'राम कुमार', mother_name: 'सीता', spouse_name: '', dob: '1990-05-17', gender: 'पुरुष', mobile: '9876543210', email: '', loan_amount: '500000',
    loan_purpose: 'व्यापार / बिज़नेस', pan_number: PAN, account_holder: 'राम कुमार', account_number: ACCOUNT, ifsc: 'SBIN0001234',
    state: 'Uttar Pradesh', city: 'Agra', city_other: '', address_line1: 'गाँव', address_line2: '12', address_line3: '-', address_line4: 'मंदिर', pincode: '282001',
    guarantor1_name: 'A', guarantor1_mobile: '9876500001', guarantor2_name: 'B', guarantor2_mobile: '9876500002', website: '',
    application_id: 'SK123456789', undertaking_accepted: 'yes', undertaking_time: new Date().toISOString(),
    documents: 'pan_card,aadhaar_front,aadhaar_back',
  };
  const jobForm = {
    job_profile: 'Tele Sales (Female Only)', name: 'पूजा', gender: 'महिला', email: 'p@example.com', mobile: '9876543211', whatsapp: '9876543211',
    address: 'मकान 1\r\nगली 2', state: 'Delhi', district: '__other__', district_other: 'नया ज़िला', pincode: '110001', pan_number: PAN,
    aadhaar_number: '234123412346', website: '', application_id: 'JB123456789', declaration_accepted: 'yes', submitted_at: new Date().toISOString(),
    documents: 'job_pan,job_resume',
  };

  let r = await post('/api/loan', form(loanForm));
  assert.equal(r.status, 200, r.body.msg);
  const token = r.body.upload;
  const lead = rows.at(-1);
  assert.ok(token.startsWith(`${lead.id}.loan.`));
  assert.ok(!JSON.stringify(lead).includes(PAN) && !JSON.stringify(lead).includes(ACCOUNT), 'no plaintext numbers');
  assert.equal(await unsealText(kEnv, lead.details.secure.account, `${lead.id}:account`), ACCOUNT);
  assert.match(lead.details.message, /चुने गए दस्तावेज़: पैन कार्ड, आधार \(आगे\)/);
  r = await post('/api/job', form(jobForm));
  assert.equal(r.status, 200, r.body.msg);
  const jobRow = rows.at(-1);
  const jobToken = r.body.upload;
  assert.deepEqual([jobRow.city, jobRow.details.role, jobRow.consent], ['नया ज़िला', 'Tele Sales (Female Only)', true]);
  assert.ok(!JSON.stringify(jobRow).includes('234123412346') && jobRow.details.message.includes('XXXX2346'), 'Aadhaar: last 4 only');
  assert.deepEqual(Object.keys(jobRow.details.secure), ['pan']);

  // A UTR or fee sent by an old cached page is ignored.
  assert.equal((await post('/api/loan', form({ ...loanForm, application_fee: '3500', upi_utr: '412345678901' }))).status, 200);
  assert.doesNotMatch(rows.at(-1).details.message, /UTR|शुल्क|412345678901/);

  const count = rows.length;
  for (const wrong of [
    { full_name: 'A' }, { full_name: 'x'.repeat(81) }, { mobile: '12345' }, { email: 'a@@b.com' }, { dob: '2020-01-01' }, { dob: '17-05-1990' }, { gender: 'x' },
    { loan_amount: '100' }, { loan_amount: 'abc' }, { loan_purpose: 'x' }, { pan_number: 'abc' }, { account_number: '12' }, { ifsc: 'x' }, { state: 'Mars' },
    { city: '', city_other: '' }, { address_line1: '' }, { pincode: '1' }, { guarantor2_mobile: '9876500001' }, { application_id: 'x' },
    { undertaking_accepted: 'no' }, { mother_name: '' },
  ]) assert.equal((await post('/api/loan', form({ ...loanForm, ...wrong }))).status, 400, JSON.stringify(wrong));
  for (const wrong of [{ job_profile: 'CEO' }, { gender: 'पुरुष' }, { email: '' }, { whatsapp: '1' }, { aadhaar_number: '123' }, { declaration_accepted: '' }, { address: 'x'.repeat(301) }]) {
    assert.equal((await post('/api/job', form({ ...jobForm, ...wrong }))).status, 400, JSON.stringify(wrong));
  }
  assert.equal((await post('/api/loan', form({ ...loanForm, website: 'spam' }))).body.ref, undefined, 'honeypot');
  assert.equal((await post('/api/loan', form({ ...loanForm, full_name: 'x'.repeat(200_000) }))).status, 413);
  assert.equal(rows.length, count, 'nothing refused was saved');
  let last;
  for (let i = 0; i < 9; i++) last = await post('/api/enquiry', '{"website":"bot"}', kEnv, { 'content-type': 'application/json', 'cf-connecting-ip': 'flood' });
  assert.equal(last.status, 429);

  // Contact form: refused without consent.
  const enquiry = (body) => post('/api/enquiry', JSON.stringify({ name: 'राज', phone: '9876543210', amount_range: '₹5 लाख – ₹10 लाख', website: '', ...body }), kEnv, { 'content-type': 'application/json' });
  const before = rows.length;
  for (const consent of [undefined, false, 'true']) assert.equal((await enquiry({ consent })).status, 400, `consent ${consent}`);
  assert.equal(rows.length, before);
  assert.equal((await enquiry({ consent: true })).status, 200);
  assert.equal(rows.at(-1).consent, true);
  assert.equal((await enquiry({ consent: true, amount_range: 'x' })).status, 400);
  assert.equal((await enquiry({ consent: true, name: 'x' })).status, 400);

  // Uploads: token, type, size, one per slot, Aadhaar off by default.
  const bytes = (head, size = 64) => { const b = new Uint8Array(size); b.set(typeof head === 'string' ? new TextEncoder().encode(head) : head); return b; };
  const JPG = bytes([0xff, 0xd8, 0xff, 0xe0]);
  const PDF = bytes('%PDF-1.7 test document');
  const upload = (tok, key, data, theEnv = kEnv) => post('/api/upload', form({ token: tok, key, file: new Blob([data]) }), theEnv);
  assert.equal((await upload('', 'pan_card', JPG)).status, 403);
  assert.equal((await upload(token.slice(0, -2) + 'xx', 'pan_card', JPG)).status, 403, 'forged');
  assert.equal((await upload(token.replace(lead.id, jobRow.id), 'pan_card', JPG)).status, 403, 'token is for one lead');
  assert.equal((await upload(await uploadToken(kEnv, lead, Date.now() - 31 * 60_000), 'pan_card', JPG)).status, 403, 'expired');
  assert.equal((await upload(token, 'job_resume', PDF)).status, 400, 'slot of the other form');
  assert.equal((await upload(token, '../x', PDF)).status, 400);
  assert.equal((await upload(token, 'pan_card', bytes('<html><script>'))).status, 415);
  assert.equal((await upload(token, 'pan_card', bytes('MZ'))).status, 415);
  assert.equal((await upload(jobToken, 'job_selfie', PDF)).status, 415, 'selfie must be a photo');
  assert.equal((await upload(jobToken, 'job_resume', bytes([0x50, 0x4b, 3, 4]))).status, 415, 'a plain zip is not a docx');
  assert.equal((await upload(token, 'pan_card', bytes([0xff, 0xd8, 0xff], MAX_FILE + 1))).status, 413);
  assert.equal((await upload(token, 'pan_card', bytes([0xff, 0xd8, 0xff], MAX_FILE + 200_000))).status, 413);
  assert.equal((await upload(token, 'aadhaar_front', JPG)).status, 403, 'Aadhaar copy is off by default');
  assert.equal(blobs.size, 0, 'nothing refused was stored');
  assert.equal((await upload(token, 'pan_card', JPG)).status, 200);
  assert.equal((await upload(token, 'pan_card', JPG)).status, 409, 'one file per slot');
  assert.equal((await upload(token, 'aadhaar_front', JPG, { ...kEnv, UPLOAD_AADHAAR: 'true' })).status, 200);
  assert.equal((await upload(jobToken, 'job_resume', bytes([0x50, 0x4b, 3, 4, ...new TextEncoder().encode('....word/document.xml')]))).status, 200);
  assert.ok(!Buffer.from(blobs.get(`${lead.id}/pan_card`)).subarray(13, 16).equals(Buffer.from([0xff, 0xd8, 0xff])), 'stored encrypted');
  assert.deepEqual((await call('/api/config', 'GET', null, {}, kEnv)).body.upload_aadhaar, false);

  // Admin sees numbers and documents; staff does not.
  const signIn = async (username, password) => ({ cookie: (await call('/api/admin/login', 'POST', { username, password }, {}, kEnv)).cookie.split(';')[0] });
  const admin = await signIn('admin', env.ADMIN_PASSWORD);
  const made = await call('/api/admin/users', 'POST', { username: 'sonu', name: 'Sonu', role: 'staff' }, admin, kEnv);
  const first = await call('/api/admin/login', 'POST', { username: 'sonu', password: made.body.temp_password }, {}, kEnv);
  const changed = await call('/api/admin/password', 'POST', { current: made.body.temp_password, password: 'NayaPass2026' }, { cookie: first.cookie.split(';')[0] }, kEnv);
  const staff = { cookie: changed.cookie.split(';')[0] };
  const get = (path, who, theEnv = kEnv) => handle(new Request(`https://x.test/api/admin/leads/${path}`, { headers: who }), theEnv, store);
  for (const [path, method] of [['reveal', 'POST'], ['files', 'GET'], ['files/pan_card', 'GET']]) {
    assert.equal((await call(`/api/admin/leads/${lead.id}/${path}`, method, method === 'GET' ? null : {}, staff, kEnv)).status, 403, `staff: ${path}`);
  }
  assert.equal((await call(`/api/admin/leads/${lead.id}`, 'DELETE', null, staff, kEnv)).status, 403);
  assert.equal((lead.details.history || []).length, 0);
  const listed = (await call('/api/admin/leads', 'GET', null, staff, kEnv)).body.leads.find((l) => l.id === lead.id);
  assert.deepEqual(listed.details.secure, { pan: true, account: true }, 'encrypted values never leave the server');
  const noted = (await call(`/api/admin/leads/${lead.id}`, 'PATCH', { notes: 'n' }, staff, kEnv)).body.lead;
  assert.equal(noted.details.secure.pan, true);
  assert.equal(await unsealText(kEnv, lead.details.secure.pan, `${lead.id}:pan`), PAN, 'an edit keeps the encrypted value');

  r = await call(`/api/admin/leads/${lead.id}/reveal`, 'POST', {}, admin, kEnv);
  assert.deepEqual([r.status, r.body.pan, r.body.account], [200, PAN, ACCOUNT]);
  assert.equal((await call(`/api/admin/leads/${lead.id}/files`, 'GET', null, admin, kEnv)).body.files.length, 2);
  const file = await get(`${lead.id}/files/pan_card`, admin);
  assert.equal(file.status, 200);
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), JPG);
  assert.match(file.headers.get('content-disposition'), /^attachment; filename="SK-[0-9A-F]{8}-pan_card\.jpg"$/);
  assert.deepEqual([file.headers.get('cache-control'), file.headers.get('x-content-type-options'), file.headers.get('content-type')], ['no-store', 'nosniff', 'image/jpeg']);
  assert.deepEqual(lead.details.history.map((h) => h.text).slice(-2), ['पूरा पैन / खाता नंबर देखा', 'दस्तावेज़ डाउनलोड: पैन कार्ड']);
  assert.equal(lead.details.history.at(-1).by, 'admin');
  assert.equal((await get(`${lead.id}/files/job_resume`, admin)).status, 404);
  assert.equal((await get(`${lead.id}/files/pan_card`, admin, { ...env, DATA_ENCRYPTION_KEY: hexEnv.DATA_ENCRYPTION_KEY })).status, 500, 'wrong key never returns bytes');

  // Deleting a lead deletes its files; if that fails, the lead stays.
  const broken = { ...store, removeFiles: async () => { throw new Error('storage down'); } };
  assert.equal((await call(`/api/admin/leads/${lead.id}`, 'DELETE', null, admin, kEnv, broken)).status, 502);
  assert.ok(rows.includes(lead));
  assert.equal((await call(`/api/admin/leads/${lead.id}`, 'DELETE', null, admin, kEnv)).status, 200);
  assert.ok(![...blobs.keys()].some((k) => k.startsWith(lead.id)));

  // No key: the application is saved, full numbers and documents are not, and the reply says so.
  for (const noKey of [env, { ...env, DATA_ENCRYPTION_KEY: 'too-short' }]) {
    r = await post('/api/loan', form(loanForm), noKey);
    assert.deepEqual([r.status, r.body.upload], [200, null]);
    assert.equal(rows.at(-1).details.secure, undefined);
    assert.ok(!JSON.stringify(rows.at(-1)).includes(PAN) && !JSON.stringify(rows.at(-1)).includes(ACCOUNT));
    assert.equal((await upload(token, 'pan_card', JPG, noKey)).status, 503);
  }
  // Key set but storage missing: an honest error, nothing recorded.
  const noBucket = { ...store, saveFile: async () => { throw new Error('Bucket not found'); } };
  const down = await handle(new Request('https://x.test/api/upload', { method: 'POST', headers: { 'cf-connecting-ip': 'nb' }, body: form({ token: jobToken, key: 'job_pan', file: new Blob([JPG]) }) }), kEnv, noBucket);
  assert.equal(down.status, 503);
  console.log('Form checks, encryption, upload token, type/size and staff refusal: passed.');
}
