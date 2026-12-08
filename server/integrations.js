// Integrations that run after a lead is saved. Each one is OFF until its env
// variables are set (see docs/INTEGRATIONS.md). They never block the visitor:
// the API saves the lead, answers, and runs these in the background
// (waitUntil). The result of each is stored on the lead (`sync`).
//
// Data sent out: only enquiry fields (name, mobile, city, state, amount range,
// purpose/role, message). Never identity numbers, bank details or documents.

import { appendRow, serviceAccount, sheetId } from './google-sheets.js';

const TIMEOUT_MS = 8000;

const on = (v) => ['1', 'true', 'yes', 'on'].includes(String(v || '').toLowerCase());

async function send(url, options, fetcher) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetcher(url, { ...options, signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export const leadRef = (lead) => `SK-${String(lead.id).slice(0, 8).toUpperCase()}`;

const istTime = (iso) =>
  new Date(iso || Date.now()).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

// One flat row, same columns as the Google Sheet header.
export function sheetRow(lead) {
  const d = lead.details || {};
  return {
    ref: leadRef(lead),
    date: istTime(lead.created_at),
    type: lead.type === 'job' ? 'नौकरी' : 'लोन',
    name: lead.name,
    phone: lead.phone,
    city: lead.city,
    state: lead.state || '',
    amount_range: lead.amount_range || '',
    purpose: d.purpose || '',
    role: d.role || '',
    experience: d.experience || '',
    email: lead.email || '',
    message: d.message || '',
    source: lead.source === 'admin' ? 'एडमिन' : 'वेबसाइट',
  };
}

// The sheet link comes from Admin > Settings (or GOOGLE_SHEET_URL env).
export const sheetLink = (env, settings = {}) => settings.sheet_url || env.GOOGLE_SHEET_URL || '';

export function enabled(env, settings = {}) {
  return {
    sheet: Boolean(serviceAccount(env) && sheetId(sheetLink(env, settings))),
    whatsapp: on(env.WHATSAPP_ENABLED) && Boolean(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_TEMPLATE),
    voice: on(env.VOICE_ENABLED) && Boolean(env.EXOTEL_SID && env.EXOTEL_API_KEY && env.EXOTEL_API_TOKEN && env.EXOTEL_CALLER_ID && env.EXOTEL_AGENT_NUMBER),
    email: on(env.EMAIL_ENABLED) && Boolean(env.RESEND_API_KEY && env.EMAIL_FROM && env.EMAIL_TO),
  };
}

// ---- Google Sheet (service account, see google-sheets.js) ----
async function pushToSheet(lead, env, fetcher, settings, retry) {
  await appendRow(env, fetcher, sheetLink(env, settings), sheetRow(lead), { checkDuplicate: retry });
}

// ---- WhatsApp Cloud API (Meta): approved template, sent only with consent ----
async function sendWhatsApp(lead, env, fetcher) {
  const version = env.WHATSAPP_API_VERSION || 'v21.0';
  await send(
    `https://graph.facebook.com/${version}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: `91${lead.phone}`,
        type: 'template',
        template: {
          name: env.WHATSAPP_TEMPLATE,
          language: { code: env.WHATSAPP_TEMPLATE_LANG || 'hi' },
          components: [{ type: 'body', parameters: [{ type: 'text', text: lead.name.slice(0, 60) }, { type: 'text', text: leadRef(lead) }] }],
        },
      }),
    },
    fetcher,
  );
}

// ---- Voice (Exotel "connect two numbers"): rings the office agent first, then the customer ----
async function startCall(lead, env, fetcher) {
  const host = env.EXOTEL_SUBDOMAIN || 'api.exotel.com';
  const auth = btoa(`${env.EXOTEL_API_KEY}:${env.EXOTEL_API_TOKEN}`);
  await send(
    `https://${host}/v1/Accounts/${env.EXOTEL_SID}/Calls/connect.json`,
    {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        From: env.EXOTEL_AGENT_NUMBER,
        To: `0${lead.phone}`,
        CallerId: env.EXOTEL_CALLER_ID,
        CallType: 'trans',
        CustomField: leadRef(lead),
      }).toString(),
    },
    fetcher,
  );
}

// ---- Email to the office (Resend). The visitor form has no email field. ----
async function sendEmail(lead, env, fetcher) {
  const r = sheetRow(lead);
  const lines = Object.entries(r).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
  await send(
    'https://api.resend.com/emails',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: env.EMAIL_TO.split(',').map((s) => s.trim()).filter(Boolean),
        subject: `New ${r.type} enquiry ${r.ref}: ${r.name}, ${r.city}`,
        text: `${lines.join('\n')}\n\nOpen the admin panel to update the status.`,
      }),
    },
    fetcher,
  );
}

const JOBS = { sheet: pushToSheet, whatsapp: sendWhatsApp, voice: startCall, email: sendEmail };

// Runs every enabled integration; returns { sheet: 'ok' | 'failed' | 'off', ... }.
// retry = admin pressed "sync again": the sheet skips a row that is already there,
// and WhatsApp / call are not repeated.
export async function runIntegrations(lead, env, fetcher = fetch, settings = {}, retry = false) {
  const flags = enabled(env, settings);
  const before = lead.sync || {};
  const result = {};
  await Promise.all(
    Object.entries(JOBS).map(async ([name, job]) => {
      // Auto WhatsApp / call only for website loan enquiries that gave consent.
      const customerFacing = name === 'whatsapp' || name === 'voice';
      if (!flags[name] || (customerFacing && !(lead.source === 'website' && lead.type === 'loan' && lead.consent))) {
        result[name] = 'off';
        return;
      }
      if (retry && before[name] === 'ok') {
        result[name] = 'ok';
        return;
      }
      try {
        await job(lead, env, fetcher, settings, retry);
        result[name] = 'ok';
      } catch (err) {
        console.error(`integration ${name} failed for ${leadRef(lead)}: ${err.message}`);
        result[name] = 'failed';
      }
    }),
  );
  result.at = new Date().toISOString();
  return result;
}
