import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal browser stubs. Must exist before the modules are imported.
const store = new Map();
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
globalThis.location = { hash: '', pathname: '/Tracker/', search: '' };
globalThis.history = { replaceState: (_s, _t, url) => { globalThis.location.hash = ''; globalThis.__url = url; } };
let calls = [];
let handler = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '[]' });
globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return handler(String(url), init); };

const auth = await import('../js/auth.js');
const { api } = await import('../js/api.js');
const { SUPA_KEY } = await import('../js/config.js');
const nowSec = () => Math.floor(Date.now() / 1000);
const reset = () => { store.clear(); calls = []; globalThis.location.hash = ''; };
const putSession = (over = {}) => localStorage.setItem(auth.STORAGE_KEY, JSON.stringify({ access_token: 'AT1', refresh_token: 'RT1', expires_at: nowSec() + 3600, user: { email: 'a@b.c' }, ...over }));
const json = (status, body) => ({ ok: status < 300, status, statusText: 'x', json: async () => body, text: async () => JSON.stringify(body) });

test('storage key matches the supabase-js v2 name for this project', () => {
  assert.equal(auth.STORAGE_KEY, 'sb-egqyhhqtcpssdwolbtvd-auth-token');
});

test('handleRedirect stores the session from the magic-link hash and cleans the URL', async () => {
  reset();
  globalThis.location.hash = '#access_token=AT&refresh_token=RT&expires_in=3600&token_type=bearer&type=magiclink';
  handler = async () => json(200, { id: 'u1', email: 'a@b.c' });
  const out = await auth.handleRedirect();
  assert.equal(out.session.access_token, 'AT');
  assert.equal(auth.readSession().refresh_token, 'RT');
  assert.equal(auth.sessionEmail(), 'a@b.c');
  assert.equal(globalThis.location.hash, '');
});

test('handleRedirect ignores app hashes like #today and reports link errors', async () => {
  reset();
  globalThis.location.hash = '#today';
  assert.deepEqual(await auth.handleRedirect(), {});
  globalThis.location.hash = '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
  const out = await auth.handleRedirect();
  assert.match(out.error, /expired/);
  assert.equal(auth.readSession(), null);
});

test('api uses the user token as bearer and keeps the anon key as apikey', async () => {
  reset(); putSession();
  handler = async () => json(200, []);
  await api.list('tasks');
  const h = calls.at(-1).init.headers;
  assert.equal(h.Authorization, 'Bearer AT1');
  assert.equal(h.apikey, SUPA_KEY);
});

test('api falls back to the anon key with no session (works while RLS is off)', async () => {
  reset();
  handler = async () => json(200, []);
  await api.list('tasks');
  assert.equal(calls.at(-1).init.headers.Authorization, `Bearer ${SUPA_KEY}`);
});

test('an expiring token is refreshed once, even for parallel calls, and the new token is used', async () => {
  reset(); putSession({ expires_at: nowSec() + 10 });
  handler = async url => (url.includes('grant_type=refresh_token')
    ? json(200, { access_token: 'AT2', refresh_token: 'RT2', expires_in: 3600 })
    : json(200, []));
  await Promise.all([api.list('tasks'), api.list('wthbf'), api.categories()]);
  assert.equal(calls.filter(c => c.url.includes('grant_type=refresh_token')).length, 1);
  assert.equal(calls.filter(c => !c.url.includes('/auth/')).every(c => c.init.headers.Authorization === 'Bearer AT2'), true);
  assert.equal(auth.readSession().refresh_token, 'RT2');
});

test('a 401 from the API triggers one forced refresh and a retry', async () => {
  reset(); putSession();
  let first = true;
  handler = async url => {
    if (url.includes('grant_type=refresh_token')) return json(200, { access_token: 'AT3', refresh_token: 'RT3', expires_in: 3600 });
    if (first) { first = false; return json(401, { message: 'JWT expired' }); }
    return json(200, [{ id: 1 }]);
  };
  const rows = await api.list('tasks');
  assert.deepEqual(rows, [{ id: 1 }]);
  assert.equal(calls.at(-1).init.headers.Authorization, 'Bearer AT3');
});

test('a rejected refresh token signs out and notifies', async () => {
  reset(); putSession({ expires_at: nowSec() - 5 });
  let told = null;
  const off = auth.onSignedOut(r => { told = r; });
  handler = async () => json(400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
  assert.equal(await auth.getAccessToken(), null);
  assert.equal(auth.readSession(), null);
  assert.match(told, /sign in again/i);
  off();
});

test('offline during refresh keeps the session and the still-valid token', async () => {
  reset(); putSession({ expires_at: nowSec() + 20 });
  handler = async () => { throw new TypeError('Failed to fetch'); };
  assert.equal(await auth.getAccessToken(), 'AT1');
  assert.ok(auth.readSession());
});

test('signOut clears the session and calls logout with scope=local', async () => {
  reset(); putSession();
  handler = async () => json(204, null);
  await auth.signOut();
  assert.equal(auth.readSession(), null);
  assert.match(calls.at(-1).url, /logout\?scope=local/);
});

test('sendSignInLink sends the redirect URL and requests user creation', async () => {
  reset();
  handler = async () => json(200, {});
  await auth.sendSignInLink(' a@b.c ');
  const c = calls.at(-1);
  assert.match(c.url, /\/auth\/v1\/otp\?redirect_to=https%3A%2F%2Fjanetmcleodburns\.github\.io%2FTracker%2F/);
  assert.deepEqual(JSON.parse(c.init.body), { email: 'a@b.c', create_user: true });
});
