// Google Sheets without Apps Script: a Google Cloud service account appends rows
// through the official Sheets API. The client only shares the sheet with the
// service account email (Editor) and pastes the sheet link in Admin > Settings.
// Uses WebCrypto (RS256) only, no Node-only APIs.

export const SHEET_HEADERS = ['क्रमांक', 'तारीख (IST)', 'प्रकार', 'नाम', 'मोबाइल', 'शहर', 'राज्य', 'लोन राशि', 'उद्देश्य', 'पद', 'अनुभव', 'ईमेल', 'संदेश', 'स्रोत'];
export const SHEET_KEYS = ['ref', 'date', 'type', 'name', 'phone', 'city', 'state', 'amount_range', 'purpose', 'role', 'experience', 'email', 'message', 'source'];

// https://docs.google.com/spreadsheets/d/<ID>/edit#gid=0  ->  <ID>
export function sheetId(link) {
  const m = /\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/.exec(String(link || '')) || /^([A-Za-z0-9_-]{25,})$/.exec(String(link || '').trim());
  return m ? m[1] : '';
}

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlText = (text) => b64url(new TextEncoder().encode(text));

function pemToBytes(pem) {
  const body = String(pem).replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  return Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
}

export function serviceAccount(env) {
  const email = env.GOOGLE_SA_EMAIL || '';
  const key = env.GOOGLE_SA_PRIVATE_KEY || '';
  return email && key ? { email, key } : null;
}

let cached = { token: '', exp: 0, email: '' };

async function accessToken(env, fetcher) {
  const sa = serviceAccount(env);
  const now = Math.floor(Date.now() / 1000);
  if (cached.token && cached.email === sa.email && cached.exp - 120 > now) return cached.token;
  const tokenUrl = env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
  const head = b64urlText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64urlText(
    JSON.stringify({ iss: sa.email, scope: 'https://www.googleapis.com/auth/spreadsheets', aud: tokenUrl, iat: now, exp: now + 3600 }),
  );
  const key = await crypto.subtle.importKey('pkcs8', pemToBytes(sa.key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${claims}`)));
  const res = await fetcher(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${sig}` }).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(`Google login failed (${res.status}) ${data.error || ''}`);
  cached = { token: data.access_token, exp: now + (data.expires_in || 3600), email: sa.email };
  return cached.token;
}

async function google(env, fetcher, id, path, options = {}) {
  const base = env.GOOGLE_SHEETS_API || 'https://sheets.googleapis.com';
  const token = await accessToken(env, fetcher);
  const res = await fetcher(`${base}/v4/spreadsheets/${id}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...options.headers },
  });
  const text = await res.text();
  if (!res.ok) {
    let reason = text.slice(0, 160);
    if (res.status === 403) reason = 'Sheet is not shared with the service account email (Editor).';
    if (res.status === 404) reason = 'Sheet not found: check the link.';
    throw new Error(`Google Sheets ${res.status}: ${reason}`);
  }
  return text ? JSON.parse(text) : {};
}

// Appends one row to the first tab; writes the header row if the sheet is empty.
// With checkDuplicate, a row whose reference is already there is not added again.
export async function appendRow(env, fetcher, link, row, { checkDuplicate = false } = {}) {
  const id = sheetId(link);
  if (!id) throw new Error('Sheet link is not valid.');
  const range = checkDuplicate ? 'A1:A' : 'A1';
  const top = await google(env, fetcher, id, `/values/${encodeURIComponent(range)}?majorDimension=COLUMNS`);
  const firstColumn = top.values?.[0] || [];
  if (checkDuplicate && firstColumn.includes(row.ref)) return { duplicate: true };
  const values = SHEET_KEYS.map((k) => String(row[k] ?? '').slice(0, 1000));
  const rows = firstColumn.length ? [values] : [SHEET_HEADERS, values];
  // RAW: text is stored as typed, never run as a formula.
  await google(env, fetcher, id, `/values/${encodeURIComponent('A1')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
    method: 'POST',
    body: JSON.stringify({ values: rows }),
  });
  return { duplicate: false };
}

// Admin "test connection": reads the sheet title.
export async function checkSheet(env, fetcher, link) {
  const id = sheetId(link);
  if (!id) throw new Error('Sheet link is not valid.');
  const meta = await google(env, fetcher, id, '?fields=properties.title');
  return meta.properties?.title || '';
}
