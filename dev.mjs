// Local preview: node dev.mjs  ->  http://localhost:5190
// Without Supabase settings it stores test leads in data/leads.json and encrypted documents in data/files/.
// node dev.mjs --mock-sheet : also runs a fake Google Sheets API that writes rows to
// data/mock-sheet.csv, so "admin + Sheet at the same time" can be tested offline.
// (In Admin > Settings paste any Google Sheet link; the mock accepts it.)
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { extname, join, resolve, sep } from 'node:path';
import { handle, nextTry } from './server/api.js';
import { brotliCompressSync } from 'node:zlib';

const root = import.meta.dirname;
const PUBLIC = join(root, process.argv.includes('--dist') ? 'dist' : 'public'); // --dist: test the Vercel build output
const DATA = join(root, 'data', 'leads.json');
const SETTINGS = join(root, 'data', 'settings.json');
const USERS = join(root, 'data', 'users.json');
const FILES = join(root, 'data', 'files.json');
const FILE_DIR = join(root, 'data', 'files');
const ENV_FILE = join(root, '.env');
const PORT = Number(process.env.PORT) || 5190;
const MOCK_SHEET = process.argv.includes('--mock-sheet');
const SHEET_FILE = join(root, 'data', 'mock-sheet.csv');

// First run: make a local admin password. It lives only in .env (not in git).
if (!existsSync(ENV_FILE)) {
  writeFileSync(ENV_FILE, `ADMIN_PASSWORD=${randomBytes(9).toString('base64url')}\nSESSION_SECRET=${randomBytes(32).toString('hex')}\n`);
}
const env = { ...process.env };
for (const line of readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m) env[m[1]] ??= m[2];
}
// A local encryption key, made once and kept in .env so saved files still open after a restart.
if (env.DATA_ENCRYPTION_KEY === undefined) {
  env.DATA_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  appendFileSync(ENV_FILE, `\nDATA_ENCRYPTION_KEY=${env.DATA_ENCRYPTION_KEY}\n`);
}
if (MOCK_SHEET) {
  // A fake Google: token + Sheets API endpoints served by this dev server.
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  env.GOOGLE_SA_EMAIL = 'mock-sheet@skfs-local.iam.gserviceaccount.com';
  env.GOOGLE_SA_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' });
  env.GOOGLE_TOKEN_URL = `http://127.0.0.1:${PORT}/__mock/token`;
  env.GOOGLE_SHEETS_API = `http://127.0.0.1:${PORT}/__mock/sheets`;
}

// Mock Sheets API: rows go to data/mock-sheet.csv (first column = reference).
async function mockGoogle(url, method, body) {
  if (url.pathname === '/__mock/token') return { access_token: 'mock-token', expires_in: 3600 };
  const csvRows = existsSync(SHEET_FILE) ? (await readFile(SHEET_FILE, 'utf8')).split('\n').filter(Boolean) : [];
  if (url.search.includes('fields=properties.title')) return { properties: { title: 'Mock sheet (data/mock-sheet.csv)' } };
  if (method === 'POST' && url.pathname.endsWith(':append')) {
    const { values } = JSON.parse(body);
    const lines = values.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','));
    await mkdir(join(root, 'data'), { recursive: true });
    await writeFile(SHEET_FILE, [...csvRows, ...lines].join('\n') + '\n');
    return {};
  }
  return csvRows.length ? { values: [csvRows.map((l) => JSON.parse(l.split(',')[0].replace(/""/g, '\\"')))] } : {};
}

async function readRows() {
  try {
    return JSON.parse(await readFile(DATA, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}
async function writeRows(rows) {
  await mkdir(join(root, 'data'), { recursive: true });
  await writeFile(DATA, JSON.stringify(rows, null, 2));
}
async function fileRows() {
  try {
    return JSON.parse(await readFile(FILES, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}
let lockQueue = Promise.resolve(); // one login count at a time
const fileStore = {
  getSetting: async (key) => (await fileStore.getSettings())[key],
  countTry(key, max, seconds) {
    const run = lockQueue.then(async () => {
      const row = nextTry((await fileStore.getSettings())[key], max, seconds);
      await fileStore.saveSettings({ [key]: row });
      return row;
    });
    lockQueue = run.catch(() => {});
    return run;
  },
  get: async (id) => (await readRows()).find((r) => r.id === id) || null,
  listFiles: async (leadId) => (await fileRows()).filter((f) => f.lead_id === leadId),
  async saveFile(row, bytes) {
    await mkdir(join(FILE_DIR, row.lead_id), { recursive: true });
    await writeFile(join(FILE_DIR, row.lead_id, row.doc_key), bytes);
    await writeFile(FILES, JSON.stringify([...(await fileRows()), { ...row, created_at: new Date().toISOString() }], null, 2));
  },
  readFile: async (leadId, docKey) => new Uint8Array(await readFile(join(FILE_DIR, leadId, docKey))),
  async removeFiles(leadId) {
    await rm(join(FILE_DIR, leadId), { recursive: true, force: true });
    const rows = await fileRows();
    if (rows.some((f) => f.lead_id === leadId)) await writeFile(FILES, JSON.stringify(rows.filter((f) => f.lead_id !== leadId), null, 2));
  },
  list: async () => (await readRows()).sort((a, b) => b.created_at.localeCompare(a.created_at)),
  async insert(lead) {
    const now = new Date().toISOString();
    const row = { id: randomUUID(), status: 'new', notes: '', ...lead, created_at: now, updated_at: now };
    await writeRows([...(await readRows()), row]);
    return row;
  },
  async update(id, patch) {
    const rows = await readRows();
    const row = rows.find((r) => r.id === id);
    if (!row) return null;
    Object.assign(row, patch, { updated_at: new Date().toISOString() });
    await writeRows(rows);
    return row;
  },
  async remove(id) {
    await writeRows((await readRows()).filter((r) => r.id !== id));
  },
  async listUsers() {
    try {
      return JSON.parse(await readFile(USERS, 'utf8'));
    } catch {
      return [];
    }
  },
  async insertUser(user) {
    const now = new Date().toISOString();
    const row = { id: randomUUID(), ...user, created_at: now, updated_at: now };
    await mkdir(join(root, 'data'), { recursive: true });
    await writeFile(USERS, JSON.stringify([...(await this.listUsers()), row], null, 2));
    return row;
  },
  async updateUser(id, patch) {
    const users = await this.listUsers();
    const row = users.find((u) => u.id === id);
    if (!row) return null;
    Object.assign(row, patch, { updated_at: new Date().toISOString() });
    await writeFile(USERS, JSON.stringify(users, null, 2));
    return row;
  },
  async getSettings() {
    try {
      return JSON.parse(await readFile(SETTINGS, 'utf8'));
    } catch {
      return {};
    }
  },
  async saveSettings(values) {
    await mkdir(join(root, 'data'), { recursive: true });
    await writeFile(SETTINGS, JSON.stringify({ ...(await this.getSettings()), ...values }, null, 2));
  },
};
const store = env.SUPABASE_URL ? undefined : fileStore;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (MOCK_SHEET && url.pathname.startsWith('/__mock/')) {
      let body = '';
      for await (const chunk of req) body += chunk;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(await mockGoogle(url, req.method, body)));
    }

    if (url.pathname.startsWith('/api/')) {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4_500_000) return res.writeHead(413).end(); // Vercel's limit
        chunks.push(chunk);
      }
      const request = new Request(url, {
        method: req.method,
        headers: req.headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      });
      const response = await handle(request, env, store);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }

    // Static files, with the clean URLs that Vercel serves (cleanUrls) (/privacy -> privacy.html).
    let file = resolve(PUBLIC, `.${decodeURIComponent(url.pathname)}`);
    const outside = file !== PUBLIC && !file.startsWith(PUBLIC + sep);
    if (url.pathname.endsWith('/')) file = join(file, 'index.html');
    else if (!extname(file)) {
      if (existsSync(`${file}.html`)) file = `${file}.html`;
      else if (existsSync(join(file, 'index.html'))) return res.writeHead(308, { Location: `${url.pathname}/` }).end();
    }
    const found = !outside && existsSync(file) && extname(file);
    if (!found) file = join(PUBLIC, '404.html');
    // Compress text like Vercel does, so local speed tests match production.
    let data = await readFile(file);
    const headers = { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' };
    if (/^(text\/|application\/(javascript|json|xml|manifest)|image\/svg)/.test(headers['Content-Type']) && /\bbr\b/.test(req.headers['accept-encoding'] || '')) {
      data = brotliCompressSync(data);
      headers['Content-Encoding'] = 'br';
    }
    res.writeHead(found ? 200 : 404, headers);
    res.end(data);
  } catch (err) {
    console.error(err);
    res.writeHead(500).end('Server error');
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`SKFS preview  http://localhost:${PORT}   admin: /admin/`);
  console.log(store ? 'Local storage: data/ (admin password is in .env)' : 'Storage: Supabase');
  if (MOCK_SHEET) console.log('Mock Google Sheet: data/mock-sheet.csv');
});
