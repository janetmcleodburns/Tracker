// Sign-in screen, account button, and the gate that runs before the app starts.
import { OWNER_EMAIL, STORAGE_KEY, handleRedirect, readSession, sessionEmail, sendSignInLink, verifyCode, signOut, onSignedOut, anonymousAccessWorks } from './auth.js';
import { $, esc } from './ui.js';

let screen = null, skipResolve = null, canSkip = false;

function buildScreen() {
  const el = document.createElement('div');
  el.className = 'auth-screen';
  el.id = 'auth-screen';
  el.innerHTML = `
    <form class="auth-box" id="auth-form" novalidate>
      <div class="auth-logo">✓</div>
      <h2>Janet's Tracker</h2>
      <p class="auth-sub" id="auth-sub">Sign in with an emailed link.</p>
      <label for="auth-email">Email</label>
      <input id="auth-email" type="email" autocomplete="email" inputmode="email" value="${esc(OWNER_EMAIL)}" required>
      <button class="modal-btn-primary auth-go" id="auth-send" type="submit">Email me a sign-in link</button>
      <div id="auth-code-row" hidden>
        <p class="auth-hint">Open the link in the email on this device. Or type the 6-digit code from the email, if it has one:</p>
        <input id="auth-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="123456">
        <button class="ghost-btn" id="auth-verify" type="button">Sign in with code</button>
      </div>
      <p class="auth-msg" id="auth-msg" role="status"></p>
      <button class="ghost-btn" id="auth-skip" type="button" hidden>Skip for now</button>
    </form>`;
  document.body.appendChild(el);

  const msg = (t, bad) => { const m = $('#auth-msg'); m.textContent = t; m.classList.toggle('bad', !!bad); };
  $('#auth-form').addEventListener('submit', async e => {
    e.preventDefault();
    const email = $('#auth-email').value.trim();
    if (!email) { msg('Enter your email address.', true); return; }
    const btn = $('#auth-send'); btn.disabled = true; msg('Sending…');
    try {
      await sendSignInLink(email);
      msg('Check your email for the sign-in link.');
      $('#auth-code-row').hidden = false;
    } catch (err) { msg(err.message, true); }
    btn.disabled = false;
  });
  $('#auth-verify').addEventListener('click', async () => {
    const code = $('#auth-code').value;
    if (!code.trim()) { msg('Type the code from the email.', true); return; }
    try { await verifyCode($('#auth-email').value, code); location.reload(); }
    catch (err) { msg(err.message, true); }
  });
  $('#auth-skip').addEventListener('click', () => { hideScreen(); skipResolve?.(); skipResolve = null; });
  return el;
}

async function showScreen(message, isError) {
  screen ||= buildScreen();
  screen.hidden = false;
  document.body.classList.add('auth-open');
  if (message) { const m = $('#auth-msg'); m.textContent = message; m.classList.toggle('bad', !!isError); }
  // Only offer "Skip for now" while the database is still open to the anon key (RLS off).
  canSkip = await anonymousAccessWorks();
  $('#auth-skip').hidden = !canSkip;
}
function hideScreen() {
  if (screen) screen.hidden = true;
  document.body.classList.remove('auth-open');
  renderAccountButton();
}

function renderAccountButton() {
  let btn = $('#auth-btn');
  if (!btn) {
    btn = document.createElement('button');
    btn.id = 'auth-btn';
    btn.className = 'theme-btn auth-btn';
    btn.type = 'button';
    $('.header-right').appendChild(btn);
    btn.addEventListener('click', async () => {
      if (readSession()) {
        if (!confirm(`Sign out of ${sessionEmail() || 'this account'}?`)) return;
        await signOut();
        location.reload();
      } else showScreen();
    });
  }
  const email = sessionEmail();
  if (readSession()) { btn.textContent = '⎋'; btn.title = `Signed in${email ? ' as ' + email : ''}. Click to sign out.`; btn.classList.remove('warn'); }
  else { btn.textContent = '🔓'; btn.title = 'Not signed in. Click to sign in.'; btn.classList.add('warn'); }
}

// Resolves when the app may start: signed in, or (only while RLS is off) the user chose to skip.
export async function requireAuth() {
  const { error } = await handleRedirect();

  // A sign-in link opened in another tab of this browser finishes the job here too.
  window.addEventListener('storage', e => { if (e.key === STORAGE_KEY && e.newValue && !e.oldValue) location.reload(); });
  // Refresh token rejected while using the app: show the sign-in screen again.
  onSignedOut(reason => { showScreen(reason, true); renderAccountButton(); });

  if (readSession()) { renderAccountButton(); return; }
  await showScreen(error, !!error);
  return new Promise(resolve => { skipResolve = resolve; });
}
