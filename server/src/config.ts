import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

export type ServerConfig = {
  host: string;
  port: number;
  dataDir: string;
  token: string;
  allowedOrigins: string[];
  tokenSource: 'env' | 'file' | 'generated';
  google: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  } | null;
  supabase: {
    url: string;
    serviceRoleKey: string;
  } | null;
  feedback: {
    resendApiKey: string;
    recipientEmail: string;
    fromAddress: string;
  } | null;
  coach: {
    // Server-side fallback Anthropic key. Users can override per-request by
    // pasting their own key in Settings (sent in the request body), but
    // having a fallback here means the coach feature works out-of-the-box
    // for everyone on a deployed instance.
    anthropicApiKey: string;
    // Sonnet 4.6 by default — warmer/smarter than Haiku, which the user
    // explicitly chose for this coach because the quality of encouragement
    // and book references matters more than latency or cost.
    model: string;
  } | null;
};

function loadDotEnv(cwd: string): void {
  const envPath = path.join(cwd, '.env');
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

function resolveDataDir(raw: string): string {
  return path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
}

function ensureToken(dataDir: string): { token: string; source: ServerConfig['tokenSource'] } {
  const envToken = process.env.PLANNER_TOKEN?.trim();
  if (envToken) return { token: envToken, source: 'env' };
  fs.mkdirSync(dataDir, { recursive: true });
  const tokenPath = path.join(dataDir, 'token');
  if (fs.existsSync(tokenPath)) {
    const value = fs.readFileSync(tokenPath, 'utf8').trim();
    if (value) return { token: value, source: 'file' };
  }
  const fresh = randomBytes(32).toString('hex');
  fs.writeFileSync(tokenPath, fresh + '\n', { mode: 0o600 });
  return { token: fresh, source: 'generated' };
}

export function loadConfig(): ServerConfig {
  const cwd = process.cwd();
  loadDotEnv(cwd);

  const host = process.env.HOST?.trim() || '127.0.0.1';
  const port = Number(process.env.PORT ?? 4317);
  const dataDir = resolveDataDir(process.env.DATA_DIR ?? './data');
  const { token, source } = ensureToken(dataDir);

  const extraOrigins = (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowedOrigins = Array.from(
    new Set(['http://localhost:5173', 'http://127.0.0.1:5173', ...extraOrigins]),
  );

  const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const googleRedirectUri =
    process.env.GOOGLE_REDIRECT_URI?.trim() || `http://${host}:${port}/api/auth/google/callback`;
  const google =
    googleClientId && googleClientSecret
      ? { clientId: googleClientId, clientSecret: googleClientSecret, redirectUri: googleRedirectUri }
      : null;

  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const supabase =
    supabaseUrl && supabaseServiceRoleKey
      ? { url: supabaseUrl, serviceRoleKey: supabaseServiceRoleKey }
      : null;

  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  const feedbackRecipient = process.env.FEEDBACK_RECIPIENT_EMAIL?.trim();
  // Resend's onboarding sender works without verifying a domain — perfect for
  // a single-user planner where setting up DNS for vanity feedback@ would be
  // overkill. Override with FEEDBACK_FROM_EMAIL once you've verified a domain.
  const feedbackFrom =
    process.env.FEEDBACK_FROM_EMAIL?.trim() || 'Planner Feedback <onboarding@resend.dev>';
  const feedback =
    resendApiKey && feedbackRecipient
      ? { resendApiKey, recipientEmail: feedbackRecipient, fromAddress: feedbackFrom }
      : null;

  const anthropicApiKey = process.env.ANTHROPIC_API_KEY?.trim();
  const coachModel = process.env.COACH_MODEL?.trim() || 'claude-sonnet-4-6';
  const coach = anthropicApiKey ? { anthropicApiKey, model: coachModel } : null;

  return {
    host,
    port,
    dataDir,
    token,
    allowedOrigins,
    tokenSource: source,
    google,
    supabase,
    feedback,
    coach,
  };
}

export function rotateToken(dataDir: string): string {
  fs.mkdirSync(dataDir, { recursive: true });
  const tokenPath = path.join(dataDir, 'token');
  const fresh = randomBytes(32).toString('hex');
  fs.writeFileSync(tokenPath, fresh + '\n', { mode: 0o600 });
  return fresh;
}
