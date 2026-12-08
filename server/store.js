// Live storage: Supabase REST API with the service role key (server side only).
// Use a Supabase project that belongs to this client alone.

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

  return {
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
      const rows = await call('?select=key,value', {}, 'settings');
      return Object.fromEntries(rows.map((r) => [r.key, r.value]));
    },
    async saveSettings(values) {
      const rows = Object.entries(values).map(([key, value]) => ({ key, value, updated_at: new Date().toISOString() }));
      await call('?on_conflict=key', { method: 'POST', body: JSON.stringify(rows), headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } }, 'settings');
    },
  };
}
