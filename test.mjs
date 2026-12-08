// node test.mjs  – checks the API with an in-memory store. No network, no real data.
import assert from 'node:assert/strict';
import { randomUUID, randomBytes, generateKeyPairSync, createVerify } from 'node:crypto';
import { handle } from './server/api.js';

const rows = [];
let settings = {};
const store = {
  getSettings: async () => ({ ...settings }),
  saveSettings: async (v) => { settings = { ...settings, ...v }; },
  list: async () => rows,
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

// Demo login: one click, sample data only, real leads never shown, nothing can be changed.
{
  const demoEnv = { ...env, ADMIN_DEMO: 'true' };
  assert.equal((await call('/api/admin/demo', 'POST', {}, {}, env)).status, 404, 'demo off by default');
  const me0 = await call('/api/admin/me', 'GET', null, {}, demoEnv);
  assert.equal(me0.body.demo_login, true);
  assert.equal(me0.body.password_login, true);
  const d = await call('/api/admin/demo', 'POST', {}, {}, demoEnv);
  assert.equal(d.status, 200);
  const dc = { cookie: d.cookie.split(';')[0] };
  assert.equal((await call('/api/admin/me', 'GET', null, dc, demoEnv)).body.demo, true);
  const list = await call('/api/admin/leads', 'GET', null, dc, demoEnv);
  assert.equal(list.status, 200);
  assert.ok(list.body.leads.length >= 10);
  assert.ok(list.body.leads.every((l) => l.name.endsWith('(डेमो)')), 'only sample leads');
  assert.ok(!list.body.leads.some((l) => rows.some((x) => x.id === l.id)), 'no real leads in demo');
  assert.equal((await call('/api/admin/status', 'GET', null, dc, demoEnv)).body.sample, true);
  assert.equal((await call(`/api/admin/leads/${list.body.leads[0].id}`, 'PATCH', { status: 'contacted' }, dc, demoEnv)).status, 403);
  assert.equal((await call(`/api/admin/leads/${list.body.leads[0].id}`, 'DELETE', null, dc, demoEnv)).status, 403);
  assert.equal((await call('/api/admin/leads', 'POST', loan, dc, demoEnv)).status, 403);
  assert.equal((await call('/api/admin/settings', 'PUT', { sheet_url: '' }, dc, demoEnv)).status, 403);
  assert.equal((await call('/api/admin/settings/test', 'POST', {}, dc, demoEnv)).status, 403);
  assert.equal((await call('/api/admin/leads', 'GET', null, dc, env)).status, 401, 'demo cookie dead once demo is off');
  // A demo cookie can never pass as a password session, even with "d" removed.
  const forged = { cookie: dc.cookie.replace('skfs_session=d', 'skfs_session=') };
  assert.equal((await call('/api/admin/leads', 'GET', null, forged, demoEnv)).status, 401);
  // Demo only, no password set: login page still works, real data stays locked.
  const onlyDemo = { SESSION_SECRET: env.SESSION_SECRET, ADMIN_DEMO: '1' };
  const me1 = await call('/api/admin/me', 'GET', null, {}, onlyDemo);
  assert.equal(me1.status, 200);
  assert.equal(me1.body.password_login, false);
  assert.equal((await call('/api/admin/leads', 'GET', null, {}, onlyDemo)).status, 401);
  console.log('Admin demo checks passed.');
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

  // lockout after 5 wrong passwords, even with the right one afterwards
  for (let i = 0; i < 5; i += 1) await call('/api/admin/login', 'POST', { username: 'pooja', password: 'galat-password1' }, {}, uEnv);
  assert.equal((await call('/api/admin/login', 'POST', { username: 'pooja', password: res.body.temp_password }, {}, uEnv)).status, 429);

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
