// SKFS leads API. Web-standard Request/Response, so the same code runs on
// Vercel Functions (live, api/handler.js) and on dev.mjs (local).
//
// POST   /api/lead              public: save an enquiry or job application
// POST   /api/loan, /api/job    public: full application (multipart text); returns a short-lived upload token
// POST   /api/upload            public: one document of that application (token, key, file)
// POST   /api/enquiry           public: contact form
// GET    /api/config            public: whether Aadhaar copies are accepted
// POST   /api/admin/login       { password }
// POST   /api/admin/logout
// GET    /api/admin/leads       list
// POST   /api/admin/leads       add a lead by hand
// PATCH  /api/admin/leads/:id   { status?, notes?, name?, phone?, email?, city?, state?, amount_range?, extra? }
// DELETE /api/admin/leads/:id
// POST   /api/admin/leads/:id/sync   run Google Sheet / integrations again
// POST   /api/admin/leads/:id/loan   { action } admin only: fee checks, approve, cancel, refund
// POST   /api/admin/leads/:id/reveal          admin only: full PAN / account number
// GET    /api/admin/leads/:id/files[/:key]    admin only: list / download documents
// GET    /api/admin/status        which integrations are switched on
// GET/PUT /api/admin/settings     Google Sheet link;  POST /api/admin/settings/test
// GET    /api/sheet-feed.csv?key= live CSV for Google Sheets =IMPORTDATA (only if SHEET_FEED_KEY is set)
//
// Full PAN, account number and documents are stored only encrypted (vault.js, DATA_ENCRYPTION_KEY).
// The Aadhaar number is kept only as the last 4 digits.

import { supabaseStore } from './store.js';
import { loanStep } from '../public/admin/loan.js';
import { addHistory, withHistory } from '../public/admin/history.js';
import { DOCS, MAX_FILE, MIME, aadhaarAllowed, isAadhaar, seal, sealText, sniff, unseal, unsealText, vaultReady } from './vault.js';
import { enabled, leadRef, runIntegrations, sheetLink, sheetRow } from './integrations.js';
import { SHEET_HEADERS, SHEET_KEYS, checkSheet, serviceAccount, sheetId } from './google-sheets.js';

export const STATUSES = ['new', 'contacted', 'in_progress', 'converted', 'rejected'];
export const JOB_STATUSES = ['new', 'shortlisted', 'interview', 'selected', 'rejected'];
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

// Admin edits to a saved lead. "extra" is the job post for a job, the purpose for a loan.
function leadEdits(body, lead) {
  const patch = {};
  const has = (k) => body[k] !== undefined;
  if (has('name')) {
    patch.name = clean(body.name, 80);
    if (patch.name.length < 2) throw new HttpError(400, 'कृपया अपना पूरा नाम लिखें।');
  }
  if (has('phone')) {
    patch.phone = clean(body.phone, 20).replace(/[\s-]/g, '').replace(/^(\+91|91(?=\d{10}$)|0(?=\d{10}$))/, '');
    if (!/^[6-9]\d{9}$/.test(patch.phone)) throw new HttpError(400, 'कृपया 10 अंकों का सही मोबाइल नंबर लिखें।');
  }
  if (has('email')) {
    patch.email = clean(body.email, 120);
    if (patch.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patch.email)) throw new HttpError(400, 'ईमेल सही नहीं है।');
  }
  for (const [k, max] of [['city', 60], ['state', 60], ['amount_range', 40]]) if (has(k)) patch[k] = clean(body[k], max);
  if (has('extra')) patch.details = { ...lead.details, [lead.type === 'job' ? 'role' : 'purpose']: clean(body.extra, 60) };
  return patch;
}

// ---------- public forms ----------
// Every value the real forms can send is accepted; anything else is refused with a reason.
// public/form.js sets the same length limits on the inputs, and test.mjs compares these lists with the page.
export const FORM_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh',
  'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha',
  'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Jammu and Kashmir',
  'Ladakh', 'Lakshadweep', 'Puducherry',
];
export const GENDERS = ['पुरुष', 'महिला', 'अन्य'];
export const FORM_PURPOSES = ['व्यापार / बिज़नेस', 'घर / मकान', 'शिक्षा', 'चिकित्सा', 'शादी', 'वाहन', 'अन्य'];
export const FORM_ROLES = ['Field Sales Executive', 'Team Leader', 'Sales Team Manager', 'Tele Sales (Female Only)', 'Office Assistant'];
export const FORM_AMOUNTS = ['₹3 लाख – ₹5 लाख', '₹5 लाख – ₹10 लाख', '₹10 लाख – ₹25 लाख', '₹25 लाख – ₹50 लाख'];

const MAX_FORM = 100_000;
const MOBILE = /^[6-9]\d{9}$/;
const last4 = (v) => (v ? `XXXX${v.slice(-4)}` : '');
const bad = (msg) => { throw new HttpError(400, msg); };

// One text field: trimmed, required unless optional, never silently cut.
function text(f, key, label, max, { optional = false, min = 1 } = {}) {
  const raw = f[key] ?? '';
  if (typeof raw !== 'string') bad(`${label} सही नहीं है।`);
  const v = clean(raw, Infinity);
  if (!v && optional) return '';
  if (v.length < min) bad(`कृपया ${label} सही-सही लिखें।`);
  if (v.length > max) bad(`${label} बहुत लंबा है (ज़्यादा से ज़्यादा ${max} अक्षर)।`);
  return v;
}
function match(f, key, label, re, optional = false) {
  const v = text(f, key, label, 120, { optional });
  if (v && !re.test(v)) bad(`${label} सही नहीं है।`);
  return v;
}
function pick(f, key, label, list) {
  const value = String(f[key] ?? '').normalize();
  return list.find((x) => x.normalize() === value) || bad(`कृपया ${label} सूची से चुनें।`);
}

async function readForm(request, max) {
  const type = request.headers.get('content-type') || '';
  if (!type.includes('multipart/form-data')) throw new HttpError(415, 'अनुरोध सही नहीं है।');
  const tooBig = () => new HttpError(413, 'अनुरोध बहुत बड़ा है।');
  if (Number(request.headers.get('content-length') || 0) > max) throw tooBig();
  const body = await request.arrayBuffer();
  if (body.byteLength > max) throw tooBig();
  try {
    return Object.fromEntries(await new Response(body, { headers: { 'content-type': type } }).formData());
  } catch {
    throw new HttpError(400, 'अनुरोध सही नहीं है।');
  }
}

const inr = (n) => (n ? `₹${Number(n).toLocaleString('en-IN')}` : '');
const lines = (pairs) => pairs.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n').slice(0, 3000);
// Only which documents were picked, never their file names (a name can carry an ID number).
const picked = (kind, f) => {
  const keys = String(f.documents || '').split(/[^a-z_]+/);
  return Object.entries(DOCS[kind]).filter(([k]) => keys.includes(k)).map(([, [label]]) => label).join(', ');
};

// Returns the lead to save, and the secrets that may only be stored encrypted.
export function toApplication(kind, f) {
  const loan = kind === 'loan';
  const name = text(f, loan ? 'full_name' : 'name', 'पूरा नाम', 80, { min: 2 });
  const phone = match(f, 'mobile', 'मोबाइल नंबर', MOBILE);
  const email = match(f, 'email', 'ईमेल', /^[^\s@]+@[^\s@]+\.[^\s@]+$/, loan);
  const state = pick(f, 'state', 'राज्य', FORM_STATES);
  const gender = pick(f, 'gender', 'लिंग', GENDERS);
  const pincode = match(f, 'pincode', 'पिन कोड', /^\d{6}$/);
  const pan = match(f, 'pan_number', 'पैन नंबर', /^[A-Z]{5}[0-9]{4}[A-Z]$/);
  const cityKey = loan ? 'city' : 'district';
  const other = !f[cityKey] || f[cityKey] === '__other__';
  const city = text(f, other ? `${cityKey}_other` : cityKey, loan ? 'शहर' : 'ज़िला', 60);
  const base = { name, phone, email, city, state, consent: true, source: 'website' };

  if (loan) {
    const amount = Math.round(Number(text(f, 'loan_amount', 'लोन राशि', 20)));
    if (!(amount >= 300000 && amount <= 5000000)) bad('लोन राशि ₹3 लाख से ₹50 लाख के बीच होनी चाहिए।');
    if (f.undertaking_accepted !== 'yes') bad('कृपया स्व-घोषणा स्वीकार करें।');
    const dob = match(f, 'dob', 'जन्म तिथि', /^\d{4}-\d{2}-\d{2}$/);
    const age = (Date.now() - new Date(dob)) / 31_557_600_000;
    if (!(age >= 18 && age < 121)) bad('आवेदक की उम्र कम से कम 18 वर्ष हो (जन्म तिथि जाँचें)।');
    const account = match(f, 'account_number', 'खाता संख्या', /^\d{9,18}$/);
    const guarantor = (n) => [text(f, `guarantor${n}_name`, `गारंटर ${n} का नाम`, 80), match(f, `guarantor${n}_mobile`, `गारंटर ${n} का मोबाइल`, MOBILE)];
    const [g1, g2] = [guarantor(1), guarantor(2)];
    if (g1[1] === g2[1]) bad('दोनों गारंटर के नंबर अलग-अलग हों।');
    const message = lines([
      ['आवेदन क्रमांक', match(f, 'application_id', 'आवेदन क्रमांक', /^SK\d{9}$/)],
      ['माता का नाम', text(f, 'mother_name', 'माता का नाम', 80)], ['पति/पत्नी', text(f, 'spouse_name', 'पति / पत्नी का नाम', 80, { optional: true })],
      ['जन्म तिथि', dob], ['लिंग', gender], ['पैन', last4(pan)], ['खाताधारक', text(f, 'account_holder', 'खाताधारक का नाम', 80)],
      ['खाता संख्या', last4(account)], ['IFSC', match(f, 'ifsc', 'IFSC कोड', /^[A-Z]{4}0[A-Z0-9]{6}$/)],
      ['पता', [1, 2, 3, 4].map((n) => text(f, `address_line${n}`, `पता पंक्ति ${n}`, 120)).join(', ')], ['पिन कोड', pincode],
      ['गारंटर 1', g1.join(' ')], ['गारंटर 2', g2.join(' ')],
      ['चुने गए दस्तावेज़', picked(kind, f)], ['स्व-घोषणा', match(f, 'undertaking_time', 'समय', /^[\d:.TZ-]{10,30}$/, true)],
    ]);
    const purpose = pick(f, 'loan_purpose', 'लोन का उद्देश्य', FORM_PURPOSES);
    return { lead: { ...base, type: 'loan', amount_range: inr(amount), details: { purpose, message } }, secrets: { pan, account } };
  }

  const role = pick(f, 'job_profile', 'पद', FORM_ROLES);
  if (role.startsWith('Tele Sales') && gender !== 'महिला') bad('टेली सेल्स का पद केवल महिला उम्मीदवारों के लिए है।');
  if (f.declaration_accepted !== 'yes') bad('कृपया घोषणा पर सहमति दें।');
  const message = lines([
    ['आवेदन क्रमांक', match(f, 'application_id', 'आवेदन क्रमांक', /^JB\d{9}$/)], ['लिंग', gender], ['WhatsApp', match(f, 'whatsapp', 'WhatsApp नंबर', MOBILE)],
    ['पता', text(f, 'address', 'पता', 300)], ['पिन कोड', pincode], ['पैन', last4(pan)],
    ['आधार', last4(match(f, 'aadhaar_number', 'आधार नंबर', /^[2-9]\d{11}$/))],
    ['चुने गए दस्तावेज़', picked(kind, f)],
  ]);
  return { lead: { ...base, type: 'job', amount_range: '', details: { role, message } }, secrets: { pan } };
}

export function toEnquiry(body) {
  const name = text(body, 'name', 'पूरा नाम', 80, { min: 2 });
  const phone = match(body, 'phone', 'मोबाइल नंबर', MOBILE);
  const amount = pick(body, 'amount_range', 'लोन राशि', FORM_AMOUNTS);
  if (body.consent !== true) bad('कृपया संपर्क की सहमति (✔) दें।');
  return { type: 'loan', name, phone, email: '', city: '', state: '', amount_range: amount, details: { message: 'संपर्क का अनुरोध (वेबसाइट)' }, consent: true, source: 'website' };
}

// Full numbers are encrypted before the row is written; without a key they are not kept at all.
async function sealSecrets(env, id, secrets) {
  const out = {};
  for (const [field, value] of Object.entries(secrets)) out[field] = await sealText(env, value, `${id}:${field}`);
  return out;
}

// What the admin panel gets: which secrets exist, never the encrypted bytes.
const shown = (lead) => (lead?.details?.secure
  ? { ...lead, details: { ...lead.details, secure: Object.fromEntries(Object.keys(lead.details.secure).map((k) => [k, true])) } }
  : lead);

// ---------- admin session (signed, HttpOnly cookie) ----------

const encoder = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function sign(value, secret) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
}

// Lets the browser that just applied add documents to that one application, for 30 minutes.
const UPLOAD_SECONDS = 30 * 60;
const tokenSign = (value, env) => sign(value, `upload:${env.DATA_ENCRYPTION_KEY}`);
export async function uploadToken(env, lead, now = Date.now()) {
  const value = `${lead.id}.${lead.type}.${Math.floor(now / 1000) + UPLOAD_SECONDS}`;
  return `${value}.${await tokenSign(value, env)}`;
}
async function readToken(env, token) {
  const m = /^([0-9a-f-]{36})\.(loan|job)\.(\d+)\.([\w-]+)$/.exec(String(token || ''));
  if (!m || Number(m[3]) < Date.now() / 1000 || !(await same(m[4], await tokenSign(`${m[1]}.${m[2]}.${m[3]}`, env)))) {
    throw new HttpError(403, 'अपलोड की अनुमति नहीं है या समय खत्म हो गया।');
  }
  return { id: m[1], type: m[2] };
}

async function saveUpload(env, db, form) {
  if (!vaultReady(env)) throw new HttpError(503, 'दस्तावेज़ सेव करने की सुविधा अभी बंद है।');
  const { id, type } = await readToken(env, form.token);
  const key = String(form.key || '');
  if (!Object.hasOwn(DOCS[type], key)) throw new HttpError(400, 'यह दस्तावेज़ मान्य नहीं है।');
  if (isAadhaar(key) && !aadhaarAllowed(env)) throw new HttpError(403, 'आधार की कॉपी अपलोड नहीं ली जाती।');
  const file = form.file;
  if (!file || typeof file === 'string' || !file.size) throw new HttpError(400, 'फाइल नहीं मिली।');
  if (file.size > MAX_FILE) throw new HttpError(413, 'फाइल 4 MB से छोटी होनी चाहिए।');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = sniff(bytes);
  if (!DOCS[type][key][1].includes(ext)) throw new HttpError(415, 'इस तरह की फाइल नहीं ली जाती।');
  if (!(await db.get(id))) throw new HttpError(404, 'आवेदन नहीं मिला।');
  if ((await db.listFiles(id)).some((x) => x.doc_key === key)) throw new HttpError(409, 'यह दस्तावेज़ पहले ही जमा हो चुका है।');
  await db.saveFile({ lead_id: id, doc_key: key, mime: MIME[ext], size: bytes.length }, await seal(env, bytes, `${id}:file:${key}`));
}

// Admin only. Every look at a full number or a document is written in the lead history first.
async function vaultRoute(env, db, id, action, key, who, method) {
  if (who.role !== 'admin') throw forbidden('पूरे नंबर और दस्तावेज़ सिर्फ़ एडमिन देख सकता है।');
  if (method !== (action === 'reveal' ? 'POST' : 'GET') || (action === 'reveal' && key)) throw new HttpError(405, 'यह अनुरोध मान्य नहीं है।');
  const lead = await db.get(id);
  if (!lead) throw new HttpError(404, 'लीड नहीं मिली।');
  const labels = DOCS[lead.type] || {};
  if (action === 'files' && !key) {
    const files = lead.details?.secure ? await db.listFiles(id) : [];
    return json(200, { ok: true, files: files.map((f) => ({ key: f.doc_key, label: labels[f.doc_key]?.[0] || f.doc_key, size: f.size })) });
  }
  if (!vaultReady(env)) throw new HttpError(503, 'DATA_ENCRYPTION_KEY सेट नहीं है।');
  const open = async (run) => {
    try {
      return await run();
    } catch (err) {
      console.error('decrypt', id, err.message);
      throw new HttpError(500, 'डेटा खुल नहीं पाया। DATA_ENCRYPTION_KEY वही है या नहीं, जाँचें।');
    }
  };
  const record = (note) => db.update(id, addHistory(lead, who.user.username, note));

  if (action === 'reveal') {
    if (!lead.details?.secure) throw new HttpError(404, 'इस लीड के पूरे नंबर सेव नहीं हैं।');
    const values = {};
    for (const [field, value] of Object.entries(lead.details.secure)) values[field] = await open(() => unsealText(env, value, `${id}:${field}`));
    const saved = await record('पूरा पैन / खाता नंबर देखा');
    return json(200, { ok: true, ...values, lead: shown(saved) });
  }
  const meta = (await db.listFiles(id)).find((f) => f.doc_key === key);
  if (!meta) throw new HttpError(404, 'दस्तावेज़ नहीं मिला।');
  const blob = await db.readFile(id, key);
  const bytes = await open(() => unseal(env, blob, `${id}:file:${key}`));
  await record(`दस्तावेज़ डाउनलोड: ${labels[key]?.[0] || key}`);
  const ext = Object.keys(MIME).find((e) => MIME[e] === meta.mime) || 'bin';
  return new Response(bytes, {
    headers: {
      'Content-Type': meta.mime,
      'Content-Disposition': `attachment; filename="${leadRef(lead)}-${key}.${ext}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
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

// ---------- team users, roles, lockout, idle logout ----------
// The owner signs in with ADMIN_USERNAME (default "admin") + ADMIN_PASSWORD from the server settings.
// Team members are rows in admin_users (role admin or staff), made from the panel with a one-time password.
const LOCK_TRIES = 5;
const LOCK_MS = 15 * 60_000;
const LOCK_TRIES_ALL = 50; // all networks together, so one stranger cannot lock a user out
const LOCK_SECONDS = LOCK_MS / 1000;

// One login try: { n: tries in the current window, since: seconds }. The window restarts when the limit is reached.
export function nextTry(row, max, seconds, now = Date.now() / 1000) {
  if (!row?.since || row.since <= now - seconds) return { n: 1, since: now };
  return { n: row.n + 1, since: row.n + 1 === max ? now : row.since };
}
// Used for unknown usernames (nothing is written for them) and when there is no database.
const locks = new Map();
function countInMemory(key, max) {
  const row = nextTry(locks.get(key), max, LOCK_SECONDS);
  if (locks.size > 5000) locks.clear();
  locks.set(key, row);
  return row;
}
const minutesLeft = (row) => Math.max(1, Math.ceil((row.since + LOCK_SECONDS - Date.now() / 1000) / 60));
const isLocked = (row, max) => row?.n >= max && row.since > Date.now() / 1000 - LOCK_SECONDS;

// Counts the try BEFORE the password is looked at, in one atomic step, so parallel tries cannot slip past.
async function countLogin(db, known, username, ip) {
  const mine = `lock:${username}:${ip}`;
  const all = `lock:${username}`;
  const stored = (run, fallback) => (known
    ? Promise.resolve().then(run).catch((err) => { console.error('login lock', err.message); return fallback(); })
    : Promise.resolve(fallback()));
  const read = (key) => stored(() => db().getSetting(key), () => locks.get(key));
  const count = (key, max) => stored(() => db().countTry(key, max, LOCK_SECONDS), () => countInMemory(key, max));
  const refuse = (row) => { throw new HttpError(429, `बहुत बार गलत पासवर्ड डाला गया। ${minutesLeft(row)} मिनट बाद कोशिश करें।`); };

  const before = await read(all);
  if (isLocked(before, LOCK_TRIES_ALL)) refuse(before);
  const own = await count(mine, LOCK_TRIES);
  if (own.n > LOCK_TRIES) refuse(own); // refused tries are not added to the shared count
  const total = await count(all, LOCK_TRIES_ALL);
  if (total.n > LOCK_TRIES_ALL) refuse(total);
  return {
    left: LOCK_TRIES - own.n,
    clear: () => Promise.all([mine, all].map((key) => {
      locks.delete(key);
      return stored(() => db().saveSettings({ [key]: {} }), () => {});
    })),
  };
}
const MAX_SESSION = 12 * 60 * 60; // even an active session ends after 12 hours
const idleSeconds = (env) => Math.max(5, Number(env.ADMIN_IDLE_MINUTES) || 30) * 60;
const ownerName = (env) => clean(env.ADMIN_USERNAME || 'admin', 40).toLowerCase();
const forbidden = (msg = 'यह काम सिर्फ़ एडमिन कर सकता है।') => new HttpError(403, msg);

async function ownerUser(env) {
  // Changing ADMIN_PASSWORD changes this version, which ends the owner's old sessions.
  // HMAC, so the cookie gives nothing to guess the password from.
  const ver = (await sign(`owner:${env.ADMIN_PASSWORD}`, env.SESSION_SECRET)).replace(/[^\w]/g, '').slice(0, 12);
  return { id: 'owner', username: ownerName(env), name: 'मालिक (Owner)', role: 'admin', active: true, must_change: false, ver, owner: true };
}

const publicUser = (u) => ({
  id: u.id, username: u.username, name: u.name || '', role: u.role, active: u.active !== false,
  must_change: Boolean(u.must_change), owner: Boolean(u.owner), last_login: u.last_login || null, created_at: u.created_at || null,
});

const ITER = 120_000;
async function hashPassword(password, saltText) {
  const salt = saltText ? Uint8Array.from(atob(saltText), (c) => c.charCodeAt(0)) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, key, 256);
  return `pbkdf2$${ITER}$${btoa(String.fromCharCode(...salt))}$${b64url(bits)}`;
}
async function checkPassword(password, stored) {
  const salt = String(stored || '').split('$')[2];
  if (!salt) {
    await hashPassword(password); // same time as a real check
    return false;
  }
  return same(await hashPassword(password, salt), stored);
}
function tempPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const pw = [...bytes].map((b) => abc[b % abc.length]).join('');
  return /\d/.test(pw) && /[a-z]/i.test(pw) ? pw : `${pw.slice(0, 10)}k7`;
}
function passwordProblem(password, username) {
  if (password.length < 10) return 'पासवर्ड कम से कम 10 अक्षर का हो।';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'पासवर्ड में अक्षर और अंक दोनों हों।';
  if (username && password.toLowerCase().includes(username.toLowerCase())) return 'पासवर्ड में यूज़रनेम न रखें।';
  return '';
}

async function findUser(uid, env, db) {
  if (uid === 'owner') return adminReady(env) ? ownerUser(env) : null;
  return (await db().listUsers()).find((u) => u.id === uid) || null;
}

async function issueSession(request, env, user, iat) {
  const now = Math.floor(Date.now() / 1000);
  const exp = Math.min(now + idleSeconds(env), iat + MAX_SESSION);
  const payload = `${user.id}~${user.ver}~${iat}~${exp}`;
  return cookie(request, `a${payload}.${await sign(payload, env.SESSION_SECRET)}`, exp - now);
}

// Who is signed in. Every request made by a person moves the idle timer; background refreshes do not.
async function session(request, env, db, state) {
  const raw = /(?:^|;\s*)skfs_session=([^;]+)/.exec(request.headers.get('cookie') || '')?.[1] || '';
  const now = Math.floor(Date.now() / 1000);
  const m = /^a([\w-]+)~(\w+)~(\d+)~(\d+)\.([\w-]+)$/.exec(raw);
  if (m && adminReady(env)) {
    const [, uid, ver, iat, exp] = m;
    const fresh = Number(exp) >= now && now - Number(iat) <= MAX_SESSION;
    if (fresh && (await same(m[5], await sign(`${uid}~${ver}~${iat}~${exp}`, env.SESSION_SECRET)))) {
      const user = await findUser(uid, env, db);
      if (user && user.active !== false && String(user.ver) === ver) {
        if (request.headers.get('x-background') !== '1') state.cookie = await issueSession(request, env, user, Number(iat));
        return { role: user.role, user };
      }
    }
  }
  if (!adminReady(env)) authConfig(env); // 503: login not set up
  throw new HttpError(401, 'कृपया लॉगिन करें।');
}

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
  const state = {};
  const res = await route(request, env, store, ctx, state);
  if (state.cookie && !res.headers.has('set-cookie')) res.headers.append('Set-Cookie', state.cookie);
  return res;
}

async function route(request, env, store, ctx, state) {
  const fetcher = ctx.fetch || fetch;
  const later = (promise) => (ctx.waitUntil ? ctx.waitUntil(promise) : promise);
  try {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');
    const method = request.method;
    const ip = clientIp(request, env);
    const db = () => store || supabaseStore(env);

    // Admin panel only from the office network, when ADMIN_ALLOWED_IPS is set (comma separated).
    const allowed = String(env.ADMIN_ALLOWED_IPS || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (path.startsWith('/api/admin') && allowed.length && !allowed.includes(ip)) {
      throw forbidden('एडमिन पैनल सिर्फ़ ऑफिस के नेटवर्क से खुलता है।');
    }
    const requireAdmin = async () => {
      const s = await session(request, env, db, state);
      const free = ['/api/admin/me', '/api/admin/password', '/api/admin/logout'];
      if (s.user.must_change && !free.includes(path)) throw forbidden('पहले अपना नया पासवर्ड बनाएँ।');
      return s;
    };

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
      const body = kind === 'enquiry' ? await readJson(request) : await readForm(request, MAX_FORM);
      // Hidden field that people never see; bots fill it in. The reply has no "ref", so the real form never shows success for it.
      if (body.website) return json(200, { ok: true });
      let fields;
      if (kind === 'enquiry') fields = toEnquiry(body);
      else {
        const application = toApplication(kind, body);
        fields = { id: crypto.randomUUID(), ...application.lead };
        if (vaultReady(env)) fields.details.secure = await sealSecrets(env, fields.id, application.secrets);
        else console.error('DATA_ENCRYPTION_KEY missing or invalid: full numbers and documents are not being saved');
      }
      const lead = await db().insert(fields);
      const job = syncLead(lead, env, db(), fetcher).catch((err) => console.error('sync', err.message));
      if (!ctx.waitUntil) await job;
      else later(job);
      // upload: null means documents cannot be saved; the form tells the applicant.
      const upload = fields.details.secure ? await uploadToken(env, lead) : null;
      return json(200, { ok: true, ref: leadRef(lead), ...(kind === 'enquiry' ? {} : { upload }) });
    }

    if (path === '/api/upload' && method === 'POST') {
      limit(`upload:${ip}`, 60, 10 * 60_000);
      const form = await readForm(request, MAX_FILE + 100_000);
      try {
        await saveUpload(env, db(), form);
      } catch (err) {
        if (err.status && err.status !== 503) throw err;
        console.error('upload', err.message); // for example: bucket or table missing
        throw new HttpError(503, 'दस्तावेज़ अभी सेव नहीं हो सका।');
      }
      return json(200, { ok: true });
    }

    if (path === '/api/config' && method === 'GET') return json(200, { ok: true, upload_aadhaar: aadhaarAllowed(env) });

    if (path === '/api/admin/login' && method === 'POST') {
      limit(`login:${ip}`, 20, 15 * 60_000);
      authConfig(env);
      const body = await readJson(request);
      const username = clean(body.username || ownerName(env), 40).toLowerCase();
      const password = String(body.password || '').slice(0, 200);
      const owner = username === ownerName(env);
      const found = owner ? null : (await db().listUsers()).find((u) => u.username === username);
      const tries = await countLogin(db, owner || Boolean(found), username, ip);
      let user = null;
      if (owner) {
        if (await same(password, env.ADMIN_PASSWORD)) user = await ownerUser(env);
      } else if ((await checkPassword(password, found?.pass_hash)) && found.active !== false) user = found;
      if (!user) {
        if (tries.left <= 0) throw new HttpError(429, '5 बार गलत पासवर्ड डाला गया। इस नेटवर्क से यह यूज़र 15 मिनट के लिए बंद है।');
        throw new HttpError(401, `यूज़रनेम या पासवर्ड गलत है। ${tries.left} कोशिश बाकी।`);
      }
      await tries.clear();
      if (!user.owner) await db().updateUser(user.id, { last_login: new Date().toISOString() });
      hits.delete(`login:${ip}`);
      state.cookie = await issueSession(request, env, user, Math.floor(Date.now() / 1000));
      return json(200, { ok: true, user: publicUser(user) });
    }

    // Change your own password (also the forced change after a one-time password).
    if (path === '/api/admin/password' && method === 'POST') {
      const { user } = await requireAdmin();
      if (user.owner) throw new HttpError(400, 'मालिक का पासवर्ड सर्वर सेटिंग (ADMIN_PASSWORD) से बदलता है।');
      const body = await readJson(request);
      if (!(await checkPassword(String(body.current || ''), user.pass_hash))) throw new HttpError(400, 'मौजूदा पासवर्ड गलत है।');
      const next = String(body.password || '');
      const problem = passwordProblem(next, user.username);
      if (problem) throw new HttpError(400, problem);
      if (await checkPassword(next, user.pass_hash)) throw new HttpError(400, 'नया पासवर्ड पुराने से अलग हो।');
      const saved = await db().updateUser(user.id, { pass_hash: await hashPassword(next), must_change: false, ver: Number(user.ver) + 1 });
      state.cookie = await issueSession(request, env, saved, Math.floor(Date.now() / 1000));
      return json(200, { ok: true, user: publicUser(saved) });
    }

    // Team members (admin only): list, add with a one-time password, change role, switch off, reset password.
    const userRoute = /^\/api\/admin\/users(?:\/([0-9a-f-]{36}))?$/.exec(path);
    if (userRoute) {
      const { user: me, role } = await requireAdmin();
      if (role !== 'admin') throw forbidden();
      const id = userRoute[1];
      if (!id && method === 'GET') {
        return json(200, { ok: true, users: [publicUser(await ownerUser(env)), ...(await db().listUsers()).map(publicUser)] });
      }
      if (!id && method === 'POST') {
        const body = await readJson(request);
        const username = clean(body.username, 30).toLowerCase();
        const name = clean(body.name, 60);
        const newRole = oneOf(body.role, ['admin', 'staff']) || 'staff';
        if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw new HttpError(400, 'यूज़रनेम 3-30 अक्षर का हो (a-z, 0-9, . _ -)।');
        if (name.length < 2) throw new HttpError(400, 'कृपया नाम लिखें।');
        if (username === ownerName(env) || (await db().listUsers()).some((u) => u.username === username)) {
          throw new HttpError(400, 'यह यूज़रनेम पहले से है।');
        }
        const temp = tempPassword();
        const saved = await db().insertUser({ username, name, role: newRole, pass_hash: await hashPassword(temp), must_change: true, active: true, ver: 1 });
        return json(200, { ok: true, user: publicUser(saved), temp_password: temp });
      }
      if (id && method === 'PATCH') {
        const target = (await db().listUsers()).find((u) => u.id === id);
        if (!target) throw new HttpError(404, 'यूज़र नहीं मिला।');
        if (target.id === me.id) throw new HttpError(400, 'अपना खुद का रोल या स्थिति नहीं बदल सकते।');
        const body = await readJson(request);
        const patch = {};
        let temp = '';
        if (body.role !== undefined) {
          patch.role = oneOf(body.role, ['admin', 'staff']);
          if (!patch.role) throw new HttpError(400, 'रोल सही नहीं है।');
        }
        if (body.active !== undefined) patch.active = Boolean(body.active);
        if (body.reset === true) {
          temp = tempPassword();
          Object.assign(patch, { pass_hash: await hashPassword(temp), must_change: true });
        }
        if (patch.active === false || patch.pass_hash) patch.ver = Number(target.ver) + 1; // ends their open sessions
        const saved = await db().updateUser(id, patch);
        return json(200, { ok: true, user: publicUser(saved), ...(temp ? { temp_password: temp } : {}) });
      }
      throw new HttpError(405, 'यह अनुरोध मान्य नहीं है।');
    }

    // Lets the admin page know if it is signed in without a 401 in the console.
    if (path === '/api/admin/me' && method === 'GET') {
      const s = await session(request, env, db, state).catch((err) => (err.status === 401 ? null : Promise.reject(err)));
      return json(200, {
        ok: true, signed: Boolean(s), user: s ? publicUser(s.user) : null, idle_minutes: idleSeconds(env) / 60,
      });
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
      await requireAdmin();
      const settings = await db().getSettings();
      return json(200, { ok: true, integrations: enabled(env, settings), turnstile: Boolean(env.TURNSTILE_SECRET), encryption: vaultReady(env) });
    }

    if (path === '/api/admin/settings' || path === '/api/admin/settings/test') {
      const who = await requireAdmin();
      if (who.role !== 'admin') throw forbidden();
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

    const route = /^\/api\/admin\/leads(?:\/([0-9a-f-]{36})(?:(\/sync|\/loan)|\/(reveal|files)(?:\/([a-z_]+))?)?)?$/.exec(path);
    if (route) {
      const who = await requireAdmin();
      const id = route[1];
      if (id && route[3]) return await vaultRoute(env, db(), id, route[3], route[4], who, method);
      if (id && route[2] === '/loan') {
        if (method !== 'POST') throw new HttpError(405, 'यह अनुरोध मान्य नहीं है।');
        if (who.role !== 'admin') throw forbidden('पैसे से जुड़े कदम सिर्फ़ एडमिन कर सकता है।');
        const body = await readJson(request);
        const current = (await db().list()).find((l) => l.id === id);
        if (!current) throw new HttpError(404, 'लीड नहीं मिली।');
        let patch;
        try {
          patch = loanStep(current, body, who.user.username);
        } catch (err) {
          throw new HttpError(400, err.message);
        }
        return json(200, { ok: true, lead: shown(await db().update(id, patch)) });
      }
      if (id && route[2]) {
        if (method !== 'POST') throw new HttpError(405, 'यह अनुरोध मान्य नहीं है।');
        const lead = (await db().list()).find((l) => l.id === id);
        if (!lead) throw new HttpError(404, 'लीड नहीं मिली।');
        return json(200, { ok: true, sync: await syncLead(lead, env, db(), fetcher, true) });
      }
      if (!id && method === 'GET') return json(200, { ok: true, leads: (await db().list()).map(shown) });
      if (!id && method === 'POST') {
        const lead = await db().insert(toLead(await readJson(request), 'admin'));
        lead.sync = await syncLead(lead, env, db(), fetcher); // hand-added leads also go to the sheet
        return json(200, { ok: true, lead });
      }
      if (id && method === 'PATCH') {
        const body = await readJson(request);
        const current = (await db().list()).find((l) => l.id === id);
        if (!current) throw new HttpError(404, 'लीड नहीं मिली।');
        const patch = leadEdits(body, current);
        if (body.status !== undefined) {
          if (!(current.type === 'job' ? JOB_STATUSES : STATUSES).includes(body.status)) throw new HttpError(400, 'स्टेटस सही नहीं है।');
          patch.status = body.status;
        }
        if (body.notes !== undefined) patch.notes = String(body.notes).slice(0, 2000);
        const lead = await db().update(id, withHistory(current, patch, who.user.username));
        if (!lead) throw new HttpError(404, 'लीड नहीं मिली।');
        return json(200, { ok: true, lead: shown(lead) });
      }
      if (id && method === 'DELETE') {
        if (who.role !== 'admin') throw forbidden('लीड सिर्फ़ एडमिन हटा सकता है।');
        const current = await db().get(id);
        // Documents go first: if that fails the lead stays, so no file is ever left without its lead.
        if (current?.details?.secure) {
          await db().removeFiles(id, Object.keys(DOCS[current.type])).catch((err) => {
            console.error('delete files', err.message);
            throw new HttpError(502, 'दस्तावेज़ नहीं हट पाए, इसलिए लीड भी नहीं हटाई। दोबारा कोशिश करें।');
          });
        }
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
