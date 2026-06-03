import { connection, PlannerRequestError } from '../api';

export type ConnectScreenOptions = {
  reason?: 'first-run' | 'token-rejected' | 'manual' | 'password-recovery';
  onConnected: () => void | Promise<void>;
};

// Detects a Supabase auth callback in the URL hash (set when the user clicks
// an emailed link for password recovery, signup confirmation, magic link, etc.).
export function detectAuthCallback(): { type: 'recovery' | 'signup' | 'magiclink' | null } {
  if (typeof window === 'undefined') return { type: null };
  const hash = window.location.hash || '';
  if (!hash || !hash.includes('access_token')) return { type: null };
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const type = params.get('type');
  if (type === 'recovery') return { type: 'recovery' };
  if (type === 'signup') return { type: 'signup' };
  if (type === 'magiclink') return { type: 'magiclink' };
  return { type: null };
}

// Strip the auth-callback fragment from the URL once we've consumed it so
// that a refresh doesn't trigger the same flow again.
export function clearAuthCallbackHash(): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (url.hash.includes('access_token')) {
    history.replaceState(null, '', url.pathname + url.search + '#today');
  }
}

const DEFAULTS = {
  serverUrl: '', // same-origin when using the Vite proxy
};

// True when the build was configured with Supabase env vars (public Vercel
// deployment). Public users should not see internal advanced fields.
const isPublicCloudBuild = Boolean(
  import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY,
);

export function renderConnectScreen(options: ConnectScreenOptions): HTMLElement {
  if (options.reason === 'password-recovery') return renderPasswordRecoveryScreen(options);
  if (connection.getBackendMode() === 'cloud') return renderCloudConnectScreen(options);

  const root = document.createElement('div');
  root.className = 'connect-screen';
  const headline =
    options.reason === 'token-rejected'
      ? 'Server rejected that token.'
      : options.reason === 'manual'
        ? 'Change server / token'
        : 'Connect to a remote planner server';
  const subline =
    options.reason === 'token-rejected'
      ? 'Double-check you copied the full token string (no trailing newline) or rotate it on the server.'
      : options.reason === 'manual'
        ? 'Point this browser at a different planner server, or paste a new token after rotating it.'
        : 'Looks like the planner server isn\u2019t on this machine. Enter its URL and the bearer token it printed on startup. (If you expected it to connect automatically, make sure the server is running locally on port 4317.)';

  root.innerHTML = `
    <div class="connect-card">
      <h1>${headline}</h1>
      <p class="muted">${subline}</p>
      <form class="stack gap" id="connect-form">
        <label class="field">
          <span>Server URL <span class="muted small">(leave blank if the UI is served by the same server or via the Vite proxy)</span></span>
          <input
            type="text"
            id="server-url"
            placeholder="http://localhost:4317"
            autocomplete="off"
            spellcheck="false"
          />
        </label>
        <label class="field">
          <span>Bearer token</span>
          <input
            type="password"
            id="server-token"
            placeholder="paste the token from your server terminal"
            autocomplete="off"
            spellcheck="false"
            required
          />
        </label>
        <div class="connect-actions">
          <button type="submit" class="primary">Connect</button>
          <button type="button" id="connect-cancel" class="ghost" hidden>Cancel</button>
        </div>
        <p class="connect-error" id="connect-error" hidden></p>
        <details class="connect-help">
          <summary>Where do I find the token?</summary>
          <p>
            Start the server with <code>npm run dev</code> in the <code>server/</code> folder
            (or <code>start.bat</code> from the project root). The token prints in the terminal
            and is saved to <code>server/data/token</code>. Rotate it any time with
            <code>npm run rotate-token</code>.
          </p>
          <p>
            If you're connecting from another machine or a tunnel, set the <em>Server URL</em>
            to the full URL (e.g. <code>https://planner.example.com</code>).
          </p>
        </details>
      </form>
    </div>
  `;

  const form = root.querySelector<HTMLFormElement>('#connect-form')!;
  const urlInput = root.querySelector<HTMLInputElement>('#server-url')!;
  const tokenInput = root.querySelector<HTMLInputElement>('#server-token')!;
  const err = root.querySelector<HTMLParagraphElement>('#connect-error')!;
  const cancelBtn = root.querySelector<HTMLButtonElement>('#connect-cancel')!;

  urlInput.value = connection.getServerUrl() || DEFAULTS.serverUrl;
  tokenInput.value = connection.getToken();

  if (options.reason === 'manual') {
    cancelBtn.hidden = false;
    cancelBtn.addEventListener('click', () => {
      void options.onConnected();
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    err.hidden = true;
    const url = urlInput.value.trim();
    const token = tokenInput.value.trim();
    if (!token) {
      err.hidden = false;
      err.textContent = 'Token is required.';
      return;
    }
    try {
      await connection.testConnection(url, token);
    } catch (e) {
      err.hidden = false;
      if (e instanceof PlannerRequestError) {
        err.textContent = e.message;
      } else {
        err.textContent = 'Could not reach the server. Is it running on that URL?';
      }
      return;
    }
    connection.setServerUrl(url);
    connection.setToken(token);
    await options.onConnected();
  });

  return root;
}

// Inline Google "G" mark, official multi-color version. Used on the OAuth
// button so it reads as Google sign-in at a glance.
const GOOGLE_G_SVG = `
<svg class="oauth-icon" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
  <path fill="#4285F4" d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.874 2.684-6.615z"/>
  <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.184l-2.908-2.258c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.583-5.036-3.71H.957v2.332A8.997 8.997 0 0 0 9 18z"/>
  <path fill="#FBBC05" d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z"/>
  <path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z"/>
</svg>`;

// Planner brand mark (matches /favicon.svg). Inlined so the login renders
// without a network round-trip and stays crisp at any size.
const PLANNER_LOGO_SVG = `
<svg class="brand-mark" viewBox="0 0 48 46" aria-hidden="true" focusable="false">
  <path fill="#863bff" d="M25.946 44.938c-.664.845-2.021.375-2.021-.698V33.937a2.26 2.26 0 0 0-2.262-2.262H10.287c-.92 0-1.456-1.04-.92-1.788l7.48-10.471c1.07-1.497 0-3.578-1.842-3.578H1.237c-.92 0-1.456-1.04-.92-1.788L10.013.474c.214-.297.556-.474.92-.474h28.894c.92 0 1.456 1.04.92 1.788l-7.48 10.471c-1.07 1.498 0 3.579 1.842 3.579h11.377c.943 0 1.473 1.088.89 1.83L25.947 44.94z"/>
</svg>`;

function renderCloudConnectScreen(options: ConnectScreenOptions): HTMLElement {
  const root = document.createElement('div');
  root.className = 'connect-screen connect-screen--auth';

  // For public deployments (env-baked Supabase config) we hide the URL +
  // anon-key fields and the "Use local server" button. They're useful for
  // local dev / power users overriding the connection, not for normal users
  // landing on the hosted app.
  const showAdvanced = !isPublicCloudBuild;
  const rememberStored = connection.getRememberMe();

  root.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card" role="region" aria-labelledby="auth-heading">
        <div class="auth-brand">
          ${PLANNER_LOGO_SVG}
          <span class="auth-brand-name">Planner</span>
        </div>
        <h1 class="auth-heading" id="auth-heading">Log in to continue</h1>

        <form class="auth-form" id="cloud-connect-form" novalidate>
          ${
            showAdvanced
              ? `
          <details class="auth-advanced">
            <summary>Advanced: Supabase connection</summary>
            <label class="auth-field">
              <span class="auth-label">Supabase URL</span>
              <input type="url" id="supabase-url" placeholder="https://your-project.supabase.co" autocomplete="off" />
            </label>
            <label class="auth-field">
              <span class="auth-label">Supabase anon key</span>
              <input type="password" id="supabase-anon-key" placeholder="paste anon public key" autocomplete="off" />
            </label>
            <p class="auth-hint">Your anon key is safe to store in the browser. Never paste the Supabase service-role key here.</p>
          </details>
          `
              : ''
          }

          <label class="auth-field">
            <span class="auth-label">Email <span class="auth-required" aria-hidden="true">*</span></span>
            <input type="email" id="cloud-email" autocomplete="email" placeholder="Enter your email" required />
          </label>
          <label class="auth-field">
            <span class="auth-label">Password <span class="auth-required" aria-hidden="true">*</span></span>
            <input type="password" id="cloud-password" autocomplete="current-password" placeholder="Enter your password" required minlength="6" />
          </label>

          <label class="auth-remember">
            <input type="checkbox" id="cloud-remember" ${rememberStored ? 'checked' : ''} />
            <span>Remember me</span>
            <span class="auth-remember-info" tabindex="0" aria-label="Stay signed in on this device until you sign out. Uncheck on shared computers.">i</span>
          </label>

          <button type="submit" class="auth-primary" data-action="signin">Continue</button>

          <div class="auth-divider"><span>Or</span></div>

          <button type="button" class="auth-oauth" id="cloud-google">
            ${GOOGLE_G_SVG}
            <span>Continue with Google</span>
          </button>

          <button type="button" class="auth-more" id="cloud-more-toggle" aria-expanded="false">More options</button>
          <div class="auth-more-panel" id="cloud-more-panel" hidden>
            <button type="submit" class="auth-secondary" data-action="signup">Create an account</button>
            ${
              showAdvanced
                ? '<button type="button" class="auth-secondary" id="cloud-local-mode">Use local server instead</button>'
                : ''
            }
          </div>

          <p class="auth-error" id="cloud-connect-error" hidden role="alert"></p>
          <p class="auth-info" id="cloud-connect-info" hidden></p>

          <div class="auth-footer">
            <button type="button" class="auth-link" id="cloud-forgot-password">Can't log in?</button>
            <span class="auth-footer-sep" aria-hidden="true">•</span>
            <button type="submit" class="auth-link" data-action="signup">Create an account</button>
          </div>
        </form>
      </div>
      <p class="auth-fineprint">
        By continuing you agree to our
        <a href="/terms" target="_blank" rel="noopener">Terms</a>
        and
        <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>.
        This browser stays signed in until you sign out.
      </p>
    </div>
  `;

  const form = root.querySelector<HTMLFormElement>('#cloud-connect-form')!;
  const urlInput = root.querySelector<HTMLInputElement>('#supabase-url') ?? null;
  const anonInput = root.querySelector<HTMLInputElement>('#supabase-anon-key') ?? null;
  const emailInput = root.querySelector<HTMLInputElement>('#cloud-email')!;
  const passwordInput = root.querySelector<HTMLInputElement>('#cloud-password')!;
  const rememberInput = root.querySelector<HTMLInputElement>('#cloud-remember')!;
  const err = root.querySelector<HTMLParagraphElement>('#cloud-connect-error')!;
  const info = root.querySelector<HTMLParagraphElement>('#cloud-connect-info')!;
  const localBtn = root.querySelector<HTMLButtonElement>('#cloud-local-mode') ?? null;
  const forgotBtn = root.querySelector<HTMLButtonElement>('#cloud-forgot-password')!;
  const googleBtn = root.querySelector<HTMLButtonElement>('#cloud-google')!;
  const moreBtn = root.querySelector<HTMLButtonElement>('#cloud-more-toggle')!;
  const morePanel = root.querySelector<HTMLDivElement>('#cloud-more-panel')!;

  if (urlInput) urlInput.value = connection.getSupabaseUrl();
  if (anonInput) anonInput.value = connection.getSupabaseAnonKey();

  // Persist the remember-me choice the moment it changes so the next
  // getSupabase() call (e.g. the Google OAuth redirect) picks up the right
  // storage backend even before the user clicks Continue.
  rememberInput.addEventListener('change', () => {
    connection.setRememberMe(rememberInput.checked);
  });

  moreBtn.addEventListener('click', () => {
    const open = morePanel.hidden;
    morePanel.hidden = !open;
    moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });

  localBtn?.addEventListener('click', async () => {
    connection.setBackendMode('local');
    await options.onConnected();
  });

  // Apply Supabase URL/anon-key overrides (if the advanced section is open
  // and populated) before any auth call. Centralised here so signup, signin,
  // Google, and forgot-password all share the same prelude.
  const applyAdvancedOverrides = () => {
    if (urlInput && anonInput && (urlInput.value || anonInput.value)) {
      connection.setSupabaseConfig(urlInput.value, anonInput.value);
    }
  };

  forgotBtn.addEventListener('click', async () => {
    err.hidden = true;
    info.hidden = true;
    const email = emailInput.value.trim();
    if (!email) {
      err.hidden = false;
      err.textContent = "Enter your email above first, then click “Can't log in?”.";
      return;
    }
    try {
      applyAdvancedOverrides();
      await connection.resetPassword(email);
      info.hidden = false;
      info.textContent = `Password reset email sent to ${email}. Check your inbox (and spam folder).`;
    } catch (e) {
      err.hidden = false;
      err.textContent = e instanceof PlannerRequestError ? e.message : 'Could not send reset email.';
    }
  });

  googleBtn.addEventListener('click', async () => {
    err.hidden = true;
    info.hidden = true;
    googleBtn.disabled = true;
    try {
      applyAdvancedOverrides();
      // Save remember-me first — signInWithOAuth triggers a full-page
      // redirect, and on return we want the right storage in place.
      connection.setRememberMe(rememberInput.checked);
      await connection.signInWithGoogle();
      // The browser navigates away here. If we're still around, the redirect
      // didn't fire (provider not configured, popup blocker, etc.) — the
      // catch below will surface the error.
    } catch (e) {
      googleBtn.disabled = false;
      err.hidden = false;
      err.textContent = e instanceof PlannerRequestError ? e.message : 'Could not start Google sign-in.';
    }
  });

  let submitAction: 'signin' | 'signup' = 'signin';
  root.querySelectorAll<HTMLButtonElement>('button[type="submit"][data-action]').forEach((button) => {
    button.addEventListener('click', () => {
      submitAction = button.dataset.action === 'signup' ? 'signup' : 'signin';
    });
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    err.hidden = true;
    info.hidden = true;
    const email = emailInput.value.trim();
    if (!email) {
      err.hidden = false;
      err.textContent = 'Enter your email.';
      emailInput.focus();
      return;
    }
    if (passwordInput.value.length < 6) {
      err.hidden = false;
      err.textContent = 'Password must be at least 6 characters.';
      passwordInput.focus();
      return;
    }
    try {
      applyAdvancedOverrides();
      connection.setRememberMe(rememberInput.checked);
      if (submitAction === 'signup') {
        const result = await connection.signUp(email, passwordInput.value);
        if (result.requiresEmailConfirmation) {
          info.hidden = false;
          info.textContent = `Account created. Check ${email} for a verification link, then come back here and sign in.`;
          return;
        }
      } else {
        await connection.signIn(email, passwordInput.value);
      }
      await options.onConnected();
    } catch (e) {
      err.hidden = false;
      err.textContent = e instanceof PlannerRequestError ? e.message : 'Could not sign in.';
    }
  });

  return root;
}

function renderPasswordRecoveryScreen(options: ConnectScreenOptions): HTMLElement {
  const root = document.createElement('div');
  root.className = 'connect-screen';
  root.innerHTML = `
    <div class="connect-card">
      <h1>Set a new password</h1>
      <p class="muted">You're signed in via the recovery link. Pick a new password to finish.</p>
      <form class="stack gap" id="recovery-form">
        <label class="field">
          <span>New password</span>
          <input type="password" id="recovery-password" autocomplete="new-password" required minlength="6" />
        </label>
        <label class="field">
          <span>Confirm new password</span>
          <input type="password" id="recovery-password-confirm" autocomplete="new-password" required minlength="6" />
        </label>
        <div class="connect-actions">
          <button type="submit" class="primary">Set password and continue</button>
        </div>
        <p class="connect-error" id="recovery-error" hidden></p>
        <p class="connect-info" id="recovery-info" hidden></p>
      </form>
    </div>
  `;
  const form = root.querySelector<HTMLFormElement>('#recovery-form')!;
  const passwordInput = root.querySelector<HTMLInputElement>('#recovery-password')!;
  const confirmInput = root.querySelector<HTMLInputElement>('#recovery-password-confirm')!;
  const err = root.querySelector<HTMLParagraphElement>('#recovery-error')!;
  const info = root.querySelector<HTMLParagraphElement>('#recovery-info')!;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    err.hidden = true;
    info.hidden = true;
    if (passwordInput.value !== confirmInput.value) {
      err.hidden = false;
      err.textContent = 'Passwords do not match.';
      return;
    }
    try {
      await connection.updatePassword(passwordInput.value);
      info.hidden = false;
      info.textContent = 'Password updated. Loading your planner…';
      clearAuthCallbackHash();
      setTimeout(() => void options.onConnected(), 600);
    } catch (e) {
      err.hidden = false;
      err.textContent = e instanceof PlannerRequestError ? e.message : 'Could not update password.';
    }
  });

  return root;
}
