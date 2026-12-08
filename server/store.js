// Live storage: Supabase REST API with the service role key (server side only).
// Use a Supabase project that belongs to this client alone.

const BUCKET = 'lead-files'; // private bucket, see supabase/schema.sql

export function supabaseStore(env) {
  const base = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!base || !key) {
    const err = new Error('डेटाबेस सेट नहीं है।');
    err.status = 503;
    throw err;
  }

  async function call(query, options = {}, table = 'leads') {
    const res = await fetch(`${base}/rest/v1/${table}${query}`, {
      ...options,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
        ...options.headers,
      },
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : [];
  }

  // Storage API. Everything stored here is already encrypted.
  async function storage(path, options = {}) {
    const res = await fetch(`${base}/storage/v1/object/${path}`, {
      ...options,
      headers: { apikey: key, Authorization: `Bearer ${key}`, ...options.headers },
    });
    if (!res.ok) throw new Error(`Supabase storage ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res;
  }

  return {
    async get(id) {
      return (await call(`?select=*&id=eq.${id}`))[0] || null;
    },
    async listFiles(leadId) {
      return call(`?select=doc_key,mime,size,created_at&lead_id=eq.${leadId}&order=doc_key`, {}, 'lead_files');
    },
    async saveFile(row, bytes) {
      await storage(`${BUCKET}/${row.lead_id}/${row.doc_key}`, { method: 'POST', body: bytes, headers: { 'Content-Type': 'application/octet-stream', 'x-upsert': 'true' } });
      await call('', { method: 'POST', body: JSON.stringify(row) }, 'lead_files');
    },
    async readFile(leadId, docKey) {
      return new Uint8Array(await (await storage(`${BUCKET}/${leadId}/${docKey}`)).arrayBuffer());
    },
    // The lead_files rows go away with the lead (on delete cascade).
    async removeFiles(leadId, docKeys) {
      const body = JSON.stringify({ prefixes: docKeys.map((k) => `${leadId}/${k}`) });
      await storage(BUCKET, { method: 'DELETE', body, headers: { 'Content-Type': 'application/json' } }).catch((err) => {
        if (!/bucket not found/i.test(err.message)) throw err; // no bucket = nothing was ever stored
      });
    },
    // Supabase returns at most 1000 rows per request, so read in pages.
    async list() {
      const all = [];
      for (let offset = 0; offset < 20000; offset += 1000) {
        const rows = await call(`?select=*&order=created_at.desc,id&limit=1000&offset=${offset}`);
        all.push(...rows);
        if (rows.length < 1000) break;
      }
      return all;
    },
    async insert(lead) {
      return (await call('', { method: 'POST', body: JSON.stringify(lead) }))[0];
    },
    async update(id, patch) {
      const body = JSON.stringify({ ...patch, updated_at: new Date().toISOString() });
      return (await call(`?id=eq.${id}`, { method: 'PATCH', body }))[0] || null;
    },
    async remove(id) {
      await call(`?id=eq.${id}`, { method: 'DELETE' });
    },
    // Team members of the admin panel (admin_users table).
    async listUsers() {
      return call('?select=*&order=created_at', {}, 'admin_users');
    },
    async insertUser(user) {
      return (await call('', { method: 'POST', body: JSON.stringify(user) }, 'admin_users'))[0];
    },
    async updateUser(id, patch) {
      const body = JSON.stringify({ ...patch, updated_at: new Date().toISOString() });
      return (await call(`?id=eq.${id}`, { method: 'PATCH', body }, 'admin_users'))[0] || null;
    },
    // Small key/value settings (for example the Google Sheet link).
    async getSettings() {
      const rows = await call('?select=key,value&key=not.like.lock:*', {}, 'settings');
      return Object.fromEntries(rows.map((r) => [r.key, r.value]));
    },
    async getSetting(name) {
      return (await call(`?select=value&key=eq.${encodeURIComponent(name)}`, {}, 'settings'))[0]?.value;
    },
    // Atomic in the database (count_login_try in schema.sql), so parallel logins are all counted.
    async countTry(name, max, seconds) {
      return call('', { method: 'POST', body: JSON.stringify({ p_key: name, p_max: max, p_seconds: seconds }) }, 'rpc/count_login_try');
    },
    async saveSettings(values) {
      const rows = Object.entries(values).map(([key, value]) => ({ key, value, updated_at: new Date().toISOString() }));
      await call('?on_conflict=key', { method: 'POST', body: JSON.stringify(rows), headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } }, 'settings');
    },
  };
}
