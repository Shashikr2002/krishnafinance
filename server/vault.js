// Encryption for full ID / bank numbers and uploaded documents: AES-256-GCM (WebCrypto).
// Key: DATA_ENCRYPTION_KEY = 32 random bytes as 64 hex characters or base64. No key = nothing sensitive is stored.
// Stored form: [version 1][12 byte random IV][ciphertext + tag]. The lead id is bound as AAD,
// so data copied to another lead (or another field) will not open.

export const MAX_FILE = 4 * 1024 * 1024; // one file per request, under Vercel's 4.5 MB body limit

const PHOTO = ['jpg', 'png'];
const ID = [...PHOTO, 'pdf'];
const PAPER = [...ID, 'doc', 'docx'];
// Every document slot of each form: one file per slot, so a lead can never hold more than these.
export const DOCS = {
  loan: { pan_card: ['पैन कार्ड', ID], aadhaar_front: ['आधार (आगे)', ID], aadhaar_back: ['आधार (पीछे)', ID] },
  job: {
    job_pan: ['पैन कार्ड', ID], job_aadhaar_front: ['आधार (आगे)', ID], job_aadhaar_back: ['आधार (पीछे)', ID],
    job_selfie: ['सेल्फी', PHOTO], job_education: ['शिक्षा प्रमाणपत्र', PAPER], job_resume: ['रिज़्यूमे', PAPER],
  },
};
export const MIME = {
  jpg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

// Aadhaar card copies are not accepted unless the owner switches it on.
export const aadhaarAllowed = (env) => String(env.UPLOAD_AADHAAR || '').toLowerCase() === 'true';
export const isAadhaar = (docKey) => docKey.includes('aadhaar');

// The real file type from its first bytes (the name and the browser's type are not trusted).
export function sniff(bytes) {
  const starts = (...sig) => sig.every((b, i) => bytes[i] === b);
  const has = (text, upTo = bytes.length) => Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(upTo, bytes.length)).includes(text);
  if (starts(0xff, 0xd8, 0xff)) return 'jpg';
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return 'doc';
  if (starts(0x50, 0x4b, 0x03, 0x04)) return has('word/') ? 'docx' : '';
  if (has('%PDF-', 1024)) return 'pdf';
  return '';
}

function keyBytes(env) {
  const text = String(env.DATA_ENCRYPTION_KEY || '').trim();
  if (/^[0-9a-f]{64}$/i.test(text)) return Uint8Array.from(text.match(/../g), (h) => parseInt(h, 16));
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(text)) return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  return null;
}
export const vaultReady = (env) => Boolean(keyBytes(env));

const aes = (env, usage) => crypto.subtle.importKey('raw', keyBytes(env), 'AES-GCM', false, [usage]);
const gcm = (iv, aad) => ({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) });

export async function seal(env, bytes, aad) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt(gcm(iv, aad), await aes(env, 'encrypt'), bytes));
  const out = new Uint8Array(13 + data.length);
  out[0] = 1;
  out.set(iv, 1);
  out.set(data, 13);
  return out;
}

export async function unseal(env, blob, aad) {
  if (blob[0] !== 1) throw new Error('unknown format');
  return new Uint8Array(await crypto.subtle.decrypt(gcm(blob.subarray(1, 13), aad), await aes(env, 'decrypt'), blob.subarray(13)));
}

// Short values (PAN, account number) are kept as base64 text inside the lead row.
export const sealText = async (env, text, aad) => btoa(String.fromCharCode(...(await seal(env, new TextEncoder().encode(text), aad))));
export const unsealText = async (env, text, aad) => new TextDecoder().decode(await unseal(env, Uint8Array.from(atob(text), (c) => c.charCodeAt(0)), aad));
