// Supabase Auth over plain fetch (GoTrue REST), so the site keeps its no-build, no-dependency setup.
// Email magic link (implicit flow): the emailed link returns to the site with the session in the URL
// hash. The session is stored under the same localStorage key and shape that supabase-js v2 uses
// (sb-<project-ref>-auth-token), so other pages on this origin that use supabase-js pick it up too.
import { SUPA_URL, SUPA_KEY, OWNER_EMAIL, AUTH_REDIRECT_URL } from './config.js';

export const STORAGE_KEY = `sb-${new URL(SUPA_URL).hostname.split('.')[0]}-auth-token`;
const SKEW = 60; // refresh when fewer than this many seconds are left
const now = () => Math.floor(Date.now() / 1000);

// ── Session storage ──────────────────────────────────────────────────────────
export function readSession() {
  try {
    const s = JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY) || 'null');
    return s && s.access_token && s.refresh_token ? s : null;
  } catch { return null; }
}
function writeSession(raw) {
  const expiresIn = Number(raw.expires_in) || 3600;
  const s = {
    access_token: raw.access_token,
    refresh_token: raw.refresh_token,
    token_type: raw.token_type || 'bearer',
    expires_in: expiresIn,
    expires_at: Number(raw.expires_at) || now() + expiresIn,
    user: raw.user || readSession()?.user || null,
  };
  globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  return s;
}
export function clearSession() { try { globalThis.localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ } }
export const sessionEmail = () => readSession()?.user?.email || '';

// Synchronous token for places that cannot wait (requests sent while the page is closing).
export function peekAccessToken() {
  const s = readSession();
  return s && s.expires_at > now() ? s.access_token : null;
}

const listeners = new Set();
export const onSignedOut = fn => { listeners.add(fn); return () => listeners.delete(fn); };
const emitSignedOut = reason => listeners.forEach(fn => { try { fn(reason); } catch { /* ignore */ } });

// ── GoTrue calls ─────────────────────────────────────────────────────────────
async function gotrue(path, body, token) {
  const res = await fetch(`${SUPA_URL}/auth/v1/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { apikey: SUPA_KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  return { res, data };
}
const errText = (res, data) => data?.msg || data?.message || data?.error_description || data?.error || `${res.status} ${res.statusText}`;

// Email a sign-in link (and a 6-digit code, if the email template includes {{ .Token }}).
export async function sendSignInLink(email) {
  const { res, data } = await gotrue(`otp?redirect_to=${encodeURIComponent(AUTH_REDIRECT_URL)}`, { email: email.trim(), create_user: true });
  if (res.status === 429) throw new Error('Too many requests. Wait a minute and try again.');
  if (!res.ok) throw new Error(errText(res, data));
}

export async function verifyCode(email, token) {
  const { res, data } = await gotrue('verify', { type: 'email', email: email.trim(), token: token.trim() });
  if (!res.ok) throw new Error(errText(res, data));
  return writeSession(data);
}

// Call once at page load. If the URL hash came from the emailed link, store the session and tidy the URL.
// Returns { session } on success, { error } if the link failed or expired, or {} if the hash was not auth.
export async function handleRedirect() {
  const h = globalThis.location?.hash || '';
  if (!/access_token=|error_code=|error=/.test(h)) return {};
  const p = new URLSearchParams(h.slice(1));
  const tidy = () => globalThis.history?.replaceState(null, '', globalThis.location.pathname + globalThis.location.search);
  if (p.get('error') || p.get('error_code')) {
    tidy();
    return { error: (p.get('error_description') || p.get('error') || 'Sign-in link failed').replace(/\+/g, ' ') };
  }
  const at = p.get('access_token'), rt = p.get('refresh_token');
  tidy();
  if (!at || !rt) return { error: 'Sign-in link was incomplete. Request a new one.' };
  const { res, data: user } = await gotrue('user', undefined, at);
  if (!res.ok) return { error: 'Sign-in link was not accepted. Request a new one.' };
  return { session: writeSession({ access_token: at, refresh_token: rt, expires_in: p.get('expires_in'), expires_at: p.get('expires_at'), token_type: p.get('token_type'), user }) };
}

// ── Refresh ──────────────────────────────────────────────────────────────────
let refreshing = null;
function refresh(old) {
  if (!refreshing) refreshing = doRefresh(old).finally(() => { refreshing = null; });
  return refreshing;
}
async function doRefresh(old) {
  // Another tab may have refreshed already. Refresh tokens are single-use, so reuse its result.
  const cur = readSession();
  if (cur && cur.refresh_token !== old.refresh_token && cur.expires_at - now() > SKEW) return cur;
  let out;
  try { out = await gotrue('token?grant_type=refresh_token', { refresh_token: old.refresh_token }); }
  catch (e) { // offline or network error: keep the session, use the old token while it still works
    if (old.expires_at > now()) return old;
    throw new Error('Offline: could not renew your sign-in');
  }
  const { res, data } = out;
  if (res.ok && data?.access_token) return writeSession(data);
  if (res.status >= 400 && res.status < 500) { // refresh token rejected: signed out elsewhere, or expired
    const again = readSession();
    if (again && again.refresh_token !== old.refresh_token) return again; // lost a race with another tab
    clearSession();
    emitSignedOut('Your sign-in expired. Please sign in again.');
    return null;
  }
  if (old.expires_at > now()) return old;
  throw new Error('Could not renew your sign-in. Try again in a moment.');
}

// The bearer token for API calls, renewed when it is close to expiring.
// null means "not signed in" (callers then fall back to the anon key).
export async function getAccessToken(force = false) {
  const s = readSession();
  if (!s) return null;
  if (!force && s.expires_at - now() > SKEW) return s.access_token;
  return (await refresh(s))?.access_token ?? null;
}

export async function signOut() {
  const s = readSession();
  clearSession();
  if (s) { try { await gotrue('logout?scope=local', {}, s.access_token); } catch { /* best effort */ } }
}

// ── Anonymous fallback probe ─────────────────────────────────────────────────
// While RLS is still off the anon key can read the data, so the sign-in screen offers "Skip for now".
// Once RLS is on, this returns false and the skip option disappears by itself.
export async function anonymousAccessWorks() {
  try {
    const res = await fetch(`${SUPA_URL}/rest/v1/tasks?select=id&limit=1`, { headers: { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}` } });
    if (!res.ok) return false;
    const rows = await res.json();
    return Array.isArray(rows) && rows.length > 0;
  } catch { return false; }
}

export { OWNER_EMAIL };
