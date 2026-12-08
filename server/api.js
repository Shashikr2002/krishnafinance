// SKFS leads API. Web-standard Request/Response, so the same code runs on
// Vercel Functions (live, api/handler.js) and on dev.mjs (local).
//
// POST   /api/lead              public: save an enquiry or job application
// POST   /api/admin/login       { password }
// POST   /api/admin/logout
// GET    /api/admin/leads       list
// POST   /api/admin/leads       add a lead by hand
// PATCH  /api/admin/leads/:id   { status?, notes? }
// DELETE /api/admin/leads/:id
// POST   /api/admin/leads/:id/sync   run Google Sheet / integrations again
// GET    /api/admin/status        which integrations are switched on
// GET/PUT /api/admin/settings     Google Sheet link;  POST /api/admin/settings/test
// GET    /api/sheet-feed.csv?key= live CSV for Google Sheets =IMPORTDATA (only if SHEET_FEED_KEY is set)
//
// Identity and bank numbers are kept only as the last 4 digits; documents are not uploaded yet.

import { supabaseStore } from './store.js';
import { demoLeads, demoOn } from './demo.js';
import { enabled, leadRef, runIntegrations, sheetLink, sheetRow } from './integrations.js';
import { SHEET_HEADERS, SHEET_KEYS, checkSheet, serviceAccount, sheetId } from './google-sheets.js';

export const STATUSES = ['new', 'contacted', 'in_progress', 'converted', 'rejected'];
export const PURPOSES = ['व्यापार', 'घर निर्माण / मरम्मत', 'शिक्षा', 'चिकित्सा', 'शादी', 'अन्य'];
export const AMOUNTS = ['₹3 – 5 लाख', '₹5 – 10 लाख', '₹10 – 25 लाख', '₹25 – 50 लाख', 'अभी तय नहीं'];
export const STATES = [
  'आंध्र प्रदेश', 'अरुणाचल प्रदेश', 'असम', 'बिहार', 'छत्तीसगढ़', 'गोवा', 'गुजरात', 'हरियाणा', 'हिमाचल प्रदेश',
  'झारखंड', 'कर्नाटक', 'केरल', 'मध्य प्रदेश', 'महाराष्ट्र', 'मणिपुर', 'मेघालय', 'मिज़ोरम', 'नागालैंड', 'ओडिशा',
  'पंजाब', 'राजस्थान', 'सिक्किम', 'तमिलनाडु', 'तेलंगाना', 'त्रिपुरा', 'उत्तर प्रदेश', 'उत्तराखंड', 'पश्चिम बंगाल',
  'अंडमान और निकोबार', 'चंडीगढ़', 'दादरा नगर हवेली और दमन दीव', 'दिल्ली', 'जम्मू और कश्मीर', 'लद्दाख', 'लक्षद्वीप', 'पुडुचेरी',
];
const ROLES = ['फील्ड सेल्स एग्जीक्यूटिव', 'टीम लीडर', 'सेल्स टीम मैनेजर', 'टेली सेल्स', 'ऑफिस असिस्टेंट'];

const SESSION_SECONDS = 8 * 60 * 60;
const MAX_BODY = 10_000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });

// Per-instance limiter. It slows simple abuse; add Turnstile before running ads.
const hits = new Map();
function limit(key, max, windowMs) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) hits.clear();
  if (list.length > max) throw new HttpError(429, 'बहुत ज़्यादा प्रयास। थोड़ी देर बाद कोशिश करें।');
}

async function readJson(request) {
  if (!(request.headers.get('content-type') || '').includes('application/json')) {
    throw new HttpError(415, 'अनुरोध सही नहीं है।');
  }
  const text = await request.text();
  if (text.length > MAX_BODY) throw new HttpError(413, 'अनुरोध बहुत बड़ा है।');
  try {
    const body = JSON.parse(text);
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {
    /* handled below */
  }
  throw new HttpError(400, 'अनुरोध सही नहीं है।');
}

const clean = (v, max = 100) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const oneOf = (v, list) => (list.includes(v) ? v : '');

// Only the fields listed here are stored. No identity numbers, bank details or documents.
export function toLead(body, source = 'website') {
  const type = body.type === 'job' ? 'job' : 'loan';
  const name = clean(body.name, 80);
  const phone = clean(body.phone, 20).replace(/[\s-]/g, '').replace(/^(\+91|91(?=\d{10}$)|0(?=\d{10}$))/, '');
  const email = clean(body.email, 120);
  const city = clean(body.city, 60);
  const state = oneOf(body.state, STATES);

  if (name.length < 2) throw new HttpError(400, 'कृपया अपना पूरा नाम लिखें।');
  if (!/^[6-9]\d{9}$/.test(phone)) throw new HttpError(400, 'कृपया 10 अंकों का सही मोबाइल नंबर लिखें।');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'ईमेल सही नहीं है।');
  if (source === 'website' && body.consent !== true) throw new HttpError(400, 'कृपया संपर्क की सहमति दें।');
  if (source === 'website' && city.length < 2) throw new HttpError(400, 'कृपया अपना शहर लिखें।');
  if (source === 'website' && !state) throw new HttpError(400, 'कृपया राज्य चुनें।');

  let amountRange = '';
  const details = {};
  if (type === 'loan') {
    amountRange = oneOf(body.amount_range, AMOUNTS);
    details.purpose = oneOf(body.purpose, PURPOSES);
    if (source === 'website' && !amountRange) throw new HttpError(400, 'कृपया लोन राशि चुनें।');
    if (source === 'website' && !details.purpose) throw new HttpError(400, 'कृपया लोन का उद्देश्य चुनें।');
  } else {
    details.role = oneOf(body.role, ROLES);
    details.experience = clean(body.experience, 40);
    if (!details.role) throw new HttpError(400, 'कृपया पद चुनें।');
  }
  details.message = clean(body.message, 500);

  return { type, name, phone, email, city, state, amount_range: amountRange, details, consent: source === 'website', source };
}

// Full application forms (multipart). Text is stored; ID and bank numbers only as the last 4 digits,
// documents stay with the applicant until encrypted storage is added.
const MAX_FORM = 200_000;
const last4 = (v) => { const d = clean(v, 30).replace(/\s/g, ''); return d ? `XXXX${d.slice(-4)}` : ''; };

async function readForm(request) {
  if (!(request.headers.get('content-type') || '').includes('multipart/form-data')) throw new HttpError(415, 'अनुरोध सही नहीं है।');
  if (Number(request.headers.get('content-length') || 0) > MAX_FORM) throw new HttpError(413, 'अनुरोध बहुत बड़ा है।');
  try {
    const fd = await request.formData();
    const out = {};
    for (const [k, v] of fd.entries()) if (typeof v === 'string') out[k] = v;
    return out;
  } catch {
    throw new HttpError(400, 'अनुरोध सही नहीं है।');
  }
}

const inr = (n) => (n ? `₹${Number(n).toLocaleString('en-IN')}` : '');
const lines = (pairs) => pairs.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n').slice(0, 3000);

export function toApplication(kind, f) {
  const phone = clean(f.mobile, 20).replace(/[\s-]/g, '');
  const name = clean(kind === 'job' ? f.name : f.full_name, 80);
  const email = clean(f.email, 120);
  if (name.length < 2) throw new HttpError(400, 'कृपया अपना पूरा नाम लिखें।');
  if (!/^[6-9]\d{9}$/.test(phone)) throw new HttpError(400, 'कृपया 10 अंकों का सही मोबाइल नंबर लिखें।');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'ईमेल सही नहीं है।');
  const state = clean(f.state, 60);
  if (kind === 'loan') {
    const amount = Number(clean(f.loan_amount, 12));
    if (!(amount >= 300000 && amount <= 5000000)) throw new HttpError(400, 'लोन राशि ₹3 लाख से ₹50 लाख के बीच होनी चाहिए।');
    if (f.undertaking_accepted !== 'yes') throw new HttpError(400, 'कृपया स्व-घोषणा स्वीकार करें।');
    const city = clean(f.city === '__other__' || !f.city ? f.city_other : f.city, 60);
    const message = lines([
      ['आवेदन क्रमांक', clean(f.application_id, 30)], ['UPI UTR', clean(f.upi_utr, 20)], ['आवेदन शुल्क', inr(clean(f.application_fee, 8))],
      ['माता का नाम', clean(f.mother_name, 80)], ['पति/पत्नी', clean(f.spouse_name, 80)], ['जन्म तिथि', clean(f.dob, 12)], ['लिंग', clean(f.gender, 10)],
      ['पैन', last4(f.pan_number)], ['खाताधारक', clean(f.account_holder, 80)], ['खाता संख्या', last4(f.account_number)], ['IFSC', clean(f.ifsc, 11)],
      ['पता', [f.address_line1, f.address_line2, f.address_line3, f.address_line4].map((x) => clean(x, 120)).filter(Boolean).join(', ')], ['पिन कोड', clean(f.pincode, 6)],
      ['गारंटर 1', `${clean(f.guarantor1_name, 80)} ${clean(f.guarantor1_mobile, 12)}`.trim()], ['गारंटर 2', `${clean(f.guarantor2_name, 80)} ${clean(f.guarantor2_mobile, 12)}`.trim()],
      ['दस्तावेज़ (आवेदक के पास)', clean(f.documents, 400)], ['स्व-घोषणा', clean(f.undertaking_time, 30)],
    ]);
    return { type: 'loan', name, phone, email, city, state, amount_range: inr(amount), details: { purpose: clean(f.loan_purpose, 60), message }, consent: true, source: 'website' };
  }
  const city = clean(f.district === '__other__' || !f.district ? f.district_other : f.district, 60);
  const message = lines([
    ['आवेदन क्रमांक', clean(f.application_id, 30)], ['लिंग', clean(f.gender, 10)], ['WhatsApp', clean(f.whatsapp, 12)],
    ['पता', clean(f.address, 300)], ['पिन कोड', clean(f.pincode, 6)], ['पैन', last4(f.pan_number)], ['आधार', last4(f.aadhaar_number)],
    ['दस्तावेज़ (आवेदक के पास)', clean(f.documents, 400)],
  ]);
  const role = clean(f.job_profile, 60);
  if (!role) throw new HttpError(400, 'कृपया पद चुनें।');
  return { type: 'job', name, phone, email, city, state, amount_range: '', details: { role, message }, consent: true, source: 'website' };
}

export function toEnquiry(body) {
  const name = clean(body.name, 80);
  const phone = clean(body.phone, 20).replace(/[\s-]/g, '');
  if (name.length < 2) throw new HttpError(400, 'कृपया अपना पूरा नाम लिखें।');
  if (!/^[6-9]\d{9}$/.test(phone)) throw new HttpError(400, 'कृपया 10 अंकों का सही मोबाइल नंबर लिखें।');
  return { type: 'loan', name, phone, email: '', city: '', state: '', amount_range: clean(body.amount_range, 40), details: { message: 'संपर्क का अनुरोध (वेबसाइट)' }, consent: true, source: 'website' };
}

// ---------- admin session (signed, HttpOnly cookie) ----------

const encoder = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function sign(value, secret) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
}

// Constant-time comparison of two strings, via their hashes.
async function same(a, b) {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', encoder.encode(s))));
  const u = new Uint8Array(x);
  const v = new Uint8Array(y);
  return u.reduce((acc, byte, i) => acc | (byte ^ v[i]), 0) === 0;
}

function authConfig(env) {
  const password = env.ADMIN_PASSWORD || '';
  const secret = env.SESSION_SECRET || '';
  if (password.length < 10 || secret.length < 32) {
    throw new HttpError(503, 'एडमिन लॉगिन सेट नहीं है (ADMIN_PASSWORD, SESSION_SECRET)।');
  }
  // Changing the password ends every existing session.
  return { password, key: `${secret}:${password}` };
}

const cookie = (request, value, maxAge) => {
  const secure = new URL(request.url).protocol === 'https:' ? ' Secure;' : '';
  return `skfs_session=${value}; HttpOnly;${secure} SameSite=Strict; Path=/api/admin; Max-Age=${maxAge}`;
};

const adminReady = (env) => (env.ADMIN_PASSWORD || '').length >= 10 && (env.SESSION_SECRET || '').length >= 32;

// Returns 'admin' (password login) or 'demo' (one-click demo, sample data only).
async function requireAdmin(request, env) {
  const match = /(?:^|;\s*)skfs_session=(d?)(\d+)\.([\w-]+)/.exec(request.headers.get('cookie') || '');
  const fresh = match && Number(match[2]) >= Date.now() / 1000;
  if (fresh && match[1] === 'd') {
    if (demoOn(env) && (await same(match[3], await sign(`demo:${match[2]}`, env.SESSION_SECRET)))) return 'demo';
  } else if (fresh && adminReady(env)) {
    if (await same(match[3], await sign(match[2], authConfig(env).key))) return 'admin';
  }
  if (!adminReady(env) && !demoOn(env)) authConfig(env); // 503: login not set up
  throw new HttpError(401, 'कृपया लॉगिन करें।');
}

const DEMO_SECONDS = 2 * 60 * 60;
const demoOnly = () => new HttpError(403, 'डेमो मोड में बदलाव सेव नहीं होते। असली पैनल के लिए पासवर्ड से लॉगिन करें।');

// ---------- router ----------

// After a lead is saved: Google Sheet + switched-on integrations, then store the result.
async function syncLead(lead, env, db, fetcher, retry = false) {
  const settings = await db.getSettings().catch(() => ({}));
  const sync = await runIntegrations(lead, env, fetcher, settings, retry);
  await db.update(lead.id, { sync });
  return sync;
}

// Cloudflare optional captcha: on only when TURNSTILE_SECRET is set.
async function checkTurnstile(token, ip, env, fetcher) {
  if (!env.TURNSTILE_SECRET) return;
  const res = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: String(token || ''), remoteip: ip }),
  }).then((r) => r.json()).catch(() => ({}));
  if (!res.success) throw new HttpError(400, 'कृपया "मैं रोबोट नहीं हूँ" जाँच पूरी करें।');
}

// Client IP for rate limits. Only trust the header the host itself sets: on Vercel (env.VERCEL=1)
// x-vercel-forwarded-for / x-real-ip, elsewhere Cloudflare's cf-connecting-ip. A visitor can send any
// of these headers, so reading the wrong one would let them dodge the login and form limits.
function clientIp(request, env) {
  const h = (name) => (request.headers.get(name) || '').split(',')[0].trim();
  if (String(env.VERCEL || '') === '1') return h('x-vercel-forwarded-for') || h('x-real-ip') || 'vercel';
  return h('cf-connecting-ip') || 'local';
}

// ctx.waitUntil keeps background work alive after the reply (Vercel waitUntil); ctx.fetch is for tests.
export async function handle(request, env, store, ctx = {}) {
  const fetcher = ctx.fetch || fetch;
  const later = (promise) => (ctx.waitUntil ? ctx.waitUntil(promise) : promise);
  try {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');
    const method = request.method;
    const ip = clientIp(request, env);
    const db = () => store || supabaseStore(env);

    if (path === '/api/lead' && method === 'POST') {
      limit(`lead:${ip}`, 8, 10 * 60_000);
      const body = await readJson(request);
      // Hidden field that people never see; bots fill it in.
      if (body.website) return json(200, { ok: true });
      const fields = toLead(body);
      await checkTurnstile(body.turnstile, ip, env, fetcher);
      const lead = await db().insert(fields);
      const job = syncLead(lead, env, db(), fetcher).catch((err) => console.error('sync', err.message));
      if (!ctx.waitUntil) await job; // local/tests: finish before answering
      else later(job);
      return json(200, { ok: true, ref: leadRef(lead) });
    }

    if ((path === '/api/loan' || path === '/api/job' || path === '/api/enquiry') && method === 'POST') {
      limit(`lead:${ip}`, 8, 10 * 60_000);
      const kind = path.slice(5);
      const body = kind === 'enquiry' ? await readJson(request) : await readForm(request);
      if (body.website) return json(200, { ok: true });
      const fields = kind === 'enquiry' ? toEnquiry(body) : toApplication(kind, body);
      const lead = await db().insert(fields);
      const job = syncLead(lead, env, db(), fetcher).catch((err) => console.error('sync', err.message));
      if (!ctx.waitUntil) await job;
      else later(job);
      return json(200, { ok: true, ref: leadRef(lead) });
    }

    if (path === '/api/admin/login' && method === 'POST') {
      limit(`login:${ip}`, 5, 15 * 60_000);
      const { password, key } = authConfig(env);
      const body = await readJson(request);
      if (!(await same(String(body.password || ''), password))) throw new HttpError(401, 'पासवर्ड गलत है।');
      hits.delete(`login:${ip}`);
      const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
      return json(200, { ok: true }, { 'Set-Cookie': cookie(request, `${expires}.${await sign(String(expires), key)}`, SESSION_SECONDS) });
    }

    // One-click demo login (ADMIN_DEMO=true): sample data only, read-only.
    if (path === '/api/admin/demo' && method === 'POST') {
      if (!demoOn(env)) throw new HttpError(404, 'नहीं मिला।');
      limit(`demo:${ip}`, 20, 15 * 60_000);
      const expires = Math.floor(Date.now() / 1000) + DEMO_SECONDS;
      const value = `d${expires}.${await sign(`demo:${expires}`, env.SESSION_SECRET)}`;
      return json(200, { ok: true, demo: true }, { 'Set-Cookie': cookie(request, value, DEMO_SECONDS) });
    }

    // Lets the admin page know if it is signed in without a 401 in the console.
    if (path === '/api/admin/me' && method === 'GET') {
      const role = await requireAdmin(request, env).catch((err) => (err.status === 401 ? '' : Promise.reject(err)));
      return json(200, { ok: true, signed: Boolean(role), demo: role === 'demo', demo_login: demoOn(env), password_login: adminReady(env) });
    }

    if (path === '/api/admin/logout' && method === 'POST') {
      return json(200, { ok: true }, { 'Set-Cookie': cookie(request, '', 0) });
    }

    if (path === '/api/sheet-feed.csv' && method === 'GET') {
      limit(`feed:${ip}`, 30, 60 * 60_000);
      const feedKey = env.SHEET_FEED_KEY || '';
      if (feedKey.length < 24 || !(await same(url.searchParams.get('key') || '', feedKey))) throw new HttpError(404, 'नहीं मिला।');
      const cell = (v) => {
        let t = String(v ?? '');
        if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
        return `"${t.replace(/"/g, '""')}"`;
      };
      const rows = (await db().list()).map((l) => SHEET_KEYS.map((k) => sheetRow(l)[k]));
      const csv = [SHEET_HEADERS, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
      return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
    }

    if (path === '/api/admin/status' && method === 'GET') {
      if ((await requireAdmin(request, env)) === 'demo') {
        return json(200, { ok: true, demo: true, sample: true, integrations: enabled({}, {}), turnstile: false });
      }
      const settings = await db().getSettings();
      return json(200, { ok: true, demo: Boolean(store), integrations: enabled(env, settings), turnstile: Boolean(env.TURNSTILE_SECRET) });
    }

    if (path === '/api/admin/settings' || path === '/api/admin/settings/test') {
      if ((await requireAdmin(request, env)) === 'demo') {
        if (method !== 'GET') throw demoOnly();
        return json(200, { ok: true, sheet_url: '', env_sheet: false, service_email: '', feed: false });
      }
      const settings = await db().getSettings();
      const sa = serviceAccount(env);
      const view = () => ({
        ok: true,
        sheet_url: settings.sheet_url || '',
        env_sheet: Boolean(env.GOOGLE_SHEET_URL),
        service_email: sa ? sa.email : '',
        feed: (env.SHEET_FEED_KEY || '').length >= 24,
      });
      if (path === '/api/admin/settings' && method === 'GET') return json(200, view());
      if (path === '/api/admin/settings' && method === 'PUT') {
        const body = await readJson(request);
        const link = clean(body.sheet_url, 300);
        if (link && !sheetId(link)) throw new HttpError(400, 'यह Google Sheet का सही लिंक नहीं है।');
        settings.sheet_url = link;
        await db().saveSettings({ sheet_url: link });
        return json(200, view());
      }
      if (path === '/api/admin/settings/test' && method === 'POST') {
        if (!sa) throw new HttpError(400, 'Google service account अभी सेट नहीं है (GOOGLE_SA_EMAIL, GOOGLE_SA_PRIVATE_KEY)।');
        const link = sheetLink(env, settings);
        if (!sheetId(link)) throw new HttpError(400, 'पहले Sheet का लिंक सेव करें।');
        try {
          return json(200, { ok: true, title: await checkSheet(env, fetcher, link) });
        } catch (err) {
          throw new HttpError(400, err.message);
        }
      }
      throw new HttpError(405, 'यह अनुरोध मान्य नहीं है।');
    }

    const route = /^\/api\/admin\/leads(?:\/([0-9a-f-]{36})(\/sync)?)?$/.exec(path);
    if (route) {
      if ((await requireAdmin(request, env)) === 'demo') {
        if (route[1] || method !== 'GET') throw demoOnly();
        return json(200, { ok: true, leads: demoLeads() });
      }
      const id = route[1];
      if (id && route[2]) {
        if (method !== 'POST') throw new HttpError(405, 'यह अनुरोध मान्य नहीं है।');
        const lead = (await db().list()).find((l) => l.id === id);
        if (!lead) throw new HttpError(404, 'लीड नहीं मिली।');
        return json(200, { ok: true, sync: await syncLead(lead, env, db(), fetcher, true) });
      }
      if (!id && method === 'GET') return json(200, { ok: true, leads: await db().list() });
      if (!id && method === 'POST') {
        const lead = await db().insert(toLead(await readJson(request), 'admin'));
        lead.sync = await syncLead(lead, env, db(), fetcher); // hand-added leads also go to the sheet
        return json(200, { ok: true, lead });
      }
      if (id && method === 'PATCH') {
        const body = await readJson(request);
        const patch = {};
        if (body.status !== undefined) {
          if (!STATUSES.includes(body.status)) throw new HttpError(400, 'स्टेटस सही नहीं है।');
          patch.status = body.status;
        }
        if (body.notes !== undefined) patch.notes = String(body.notes).slice(0, 2000);
        const lead = await db().update(id, patch);
        if (!lead) throw new HttpError(404, 'लीड नहीं मिली।');
        return json(200, { ok: true, lead });
      }
      if (id && method === 'DELETE') {
        await db().remove(id);
        return json(200, { ok: true });
      }
    }

    throw new HttpError(404, 'नहीं मिला।');
  } catch (err) {
    if (!err.status) console.error(err);
    return json(err.status || 500, { ok: false, msg: err.status ? err.message : 'सर्वर में दिक्कत आई। कृपया दोबारा कोशिश करें या 94573 41290 पर कॉल करें।' });
  }
}
