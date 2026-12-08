// Thin Supabase REST (PostgREST) client. Same project and tables as the original page.
// Every call throws on a non-2xx response so callers can roll back.
// Calls carry the signed-in user's access token as the bearer and keep the anon key as `apikey`.
// With no session they fall back to the anon key, which works only while RLS is still off.
import { SUPA_URL, SUPA_KEY } from './config.js';
import { getAccessToken, peekAccessToken, readSession } from './auth.js';

export { SUPA_URL };

const BASE_HEADERS = { apikey: SUPA_KEY, 'Content-Type': 'application/json', Prefer: 'return=representation' };

export const TABLES = ['wthbf', 'tasks', 'personal_wthbf', 'personal_tasks'];

async function authHeaders(force, keepalive) {
  // A page that is closing cannot wait for a token refresh, so use the stored token as is.
  const token = keepalive ? peekAccessToken() : await getAccessToken(force);
  return { ...BASE_HEADERS, Authorization: `Bearer ${token || SUPA_KEY}` };
}

async function send(method, path, body, opts, force) {
  return fetch(`${SUPA_URL}/rest/v1/${path}`, {
    method,
    headers: await authHeaders(force, opts.keepalive),
    body: body === undefined ? undefined : JSON.stringify(body),
    keepalive: !!opts.keepalive,
  });
}

async function req(method, path, body, opts = {}) {
  let res = await send(method, path, body, opts, false);
  // Token rejected (revoked or clock skew): renew once and retry.
  if (res.status === 401 && readSession() && !opts.keepalive) res = await send(method, path, body, opts, true);
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json()).message || ''; } catch { /* ignore */ }
    throw new Error(`${res.status} ${res.statusText}${detail ? ': ' + detail : ''}`);
  }
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const enc = encodeURIComponent;

export const api = {
  list: table => req('GET', `${table}?select=*&order=sort_order.asc,id.asc`),
  categories: () => req('GET', 'categories?select=*&order=name.asc'),

  async insert(table, rows) { // rows: object or array; always resolves to an array of saved rows
    const out = await req('POST', table, rows);
    if (!Array.isArray(out) || !out.length) throw new Error('Save was not confirmed by the server');
    return out;
  },

  async update(table, id, patch, extraFilter = '') {
    const out = await req('PATCH', `${table}?id=eq.${enc(id)}${extraFilter}`, patch);
    if (!Array.isArray(out) || !out.length) {
      if (extraFilter) return null; // conditional update matched nothing (used as a lock)
      throw new Error('Item not found. It may have been deleted on another device');
    }
    return out[0];
  },

  remove: (table, id, opts) => req('DELETE', `${table}?id=eq.${enc(id)}`, undefined, opts),

  addCategory: async name => (await api.insert('categories', { name }))[0],
  removeCategory: name => req('DELETE', `categories?name=eq.${enc(name)}`),
};
