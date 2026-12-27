import { env } from 'cloudflare:workers';

const USER_COOKIE = 'arx_session';
const ADMIN_COOKIE = 'arx_admin_session';
// Accounts that are always administrators, even if their is_admin flag in
// the database was never set. Managed here so the owner can never lock
// themselves out.
export const ADMIN_EMAILS: readonly string[] = ['tojolinos@gmail.com'];
const SESSION_SECONDS = 60 * 60 * 24 * 14;
// Workers free-tier CPU budget cannot sustain 310k PBKDF2 iterations
// (requests died with HTTP 500). 50k + rate limiting (8 tries/15 min)
// + 10-char minimum passwords is the practical, working trade-off here.
export const PASSWORD_ITERATIONS = 50_000;
const AUTH_WINDOW_SECONDS = 15 * 60;
const encoder = new TextEncoder();

function toArrayBuffer(bytes: Uint8Array) {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

export type WalletUser = {
  id: string;
  email: string;
  name: string;
  username: string | null;
  avatar_updated_at: number | null;
  is_admin: number;
  demo_mode: number;
  pair_base: string;
  pair_quote: string;
  wallet_currency: string;
};

export function isAdminEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  return ADMIN_EMAILS.some((admin) => admin.toLowerCase() === normalized);
}

export function adminFlagForEmail(email: string): number {
  return isAdminEmail(email) ? 1 : 0;
}

export function isAdminUser(user: WalletUser | null): boolean {
  if (!user) return false;
  return user.is_admin === 1 || isAdminEmail(user.email);
}

function bytesToBase64Url(bytes: Uint8Array) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function base64UrlToBytes(value: string) {
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function getCookie(request: Request, name: string) {
  const prefix = `${name}=`;
  return request.headers.get('cookie')?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length) ?? null;
}

function cookie(name: string, value: string, request: Request, maxAge: number) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function userSessionCookie(value: string, request: Request, maxAge = SESSION_SECONDS) {
  return cookie(USER_COOKIE, value, request, maxAge);
}

export function adminSessionCookie(value: string, request: Request, maxAge = SESSION_SECONDS) {
  return cookie(ADMIN_COOKIE, value, request, maxAge);
}

export async function hashToken(token: string) {
  const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(encoder.encode(token)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function hashPassword(password: string, iterations = PASSWORD_ITERATIONS) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(encoder.encode(password)),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: toArrayBuffer(salt), iterations },
    key,
    256,
  );
  return { salt: bytesToBase64Url(salt), hash: bytesToBase64Url(new Uint8Array(bits)) };
}

export async function verifyPassword(
  password: string,
  salt: string,
  expectedHash: string,
  iterations = 120_000,
) {
  const key = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(encoder.encode(password)),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: toArrayBuffer(base64UrlToBytes(salt)),
      iterations,
    },
    key,
    256,
  );
  const actual = new Uint8Array(bits);
  const expected = base64UrlToBytes(expectedHash);
  if (actual.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < actual.length; index += 1) difference |= actual[index] ^ expected[index];
  return difference === 0;
}

function requestIp(request: Request) {
  return request.headers.get('cf-connecting-ip')?.trim() || 'unknown';
}

export async function authRateLimitKey(request: Request, scope: string, identity = '') {
  return hashToken(`${scope}:${requestIp(request)}:${identity}`);
}

export async function authRateLimitStatus(key: string, limit: number, now = Math.floor(Date.now() / 1000)) {
  const row = await env.DB.prepare(
    'SELECT window_started_at, attempts FROM auth_rate_limits WHERE rate_key = ? LIMIT 1',
  ).bind(key).first<{ window_started_at: number; attempts: number }>();
  if (!row || row.window_started_at <= now - AUTH_WINDOW_SECONDS || row.attempts < limit) return null;
  return Math.max(1, row.window_started_at + AUTH_WINDOW_SECONDS - now);
}

export async function recordAuthAttempt(key: string, now = Math.floor(Date.now() / 1000)) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM auth_rate_limits WHERE window_started_at < ?').bind(now - 86_400),
    env.DB.prepare(
    `INSERT INTO auth_rate_limits (rate_key, window_started_at, attempts) VALUES (?, ?, 1)
     ON CONFLICT(rate_key) DO UPDATE SET
       attempts = CASE WHEN auth_rate_limits.window_started_at <= ? THEN 1 ELSE auth_rate_limits.attempts + 1 END,
       window_started_at = CASE WHEN auth_rate_limits.window_started_at <= ? THEN excluded.window_started_at ELSE auth_rate_limits.window_started_at END`,
    ).bind(key, now, now - AUTH_WINDOW_SECONDS, now - AUTH_WINDOW_SECONDS),
  ]);
}

export async function clearAuthFailures(key: string) {
  await env.DB.prepare('DELETE FROM auth_rate_limits WHERE rate_key = ?').bind(key).run();
}

export function tooManyAttempts(retryAfter: number) {
  return Response.json(
    { error: 'Trop de tentatives. Réessayez dans quelques minutes.' },
    { status: 429, headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' } },
  );
}

export function newSessionToken() {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function getWalletUser(request: Request): Promise<WalletUser | null> {
  const token = getCookie(request, USER_COOKIE);
  if (!token) return null;
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.username, u.avatar_updated_at, u.is_admin, u.demo_mode, u.pair_base, u.pair_quote, u.wallet_currency
     FROM wallet_sessions s JOIN wallet_users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? LIMIT 1`,
  ).bind(await hashToken(token), now).first<WalletUser>();
  if (!row) return null;
  // Whitelisted owner emails are admins even if the flag was missed.
  return {
    ...row,
    username: row.username ?? null,
    avatar_updated_at: row.avatar_updated_at ?? null,
    is_admin: isAdminUser(row) ? 1 : 0,
    pair_base: row.pair_base ?? 'BTC',
    pair_quote: row.pair_quote ?? 'USD',
    wallet_currency: row.wallet_currency ?? 'MGA',
  };
}

export async function requireWalletUser(request: Request): Promise<WalletUser | Response> {
  const user = await getWalletUser(request);
  if (!user) return Response.json({ error: 'Connectez-vous pour continuer.' }, { status: 401 });
  return user;
}

export async function requireAdmin(request: Request): Promise<true | Response> {
  const now = Math.floor(Date.now() / 1000);
  // 1) Classic admin session (Cloudflare secret token, /admin page login).
  const token = getCookie(request, ADMIN_COOKIE);
  if (token) {
    const session = await env.DB.prepare(
      'SELECT token_hash FROM admin_sessions WHERE token_hash = ? AND expires_at > ? LIMIT 1',
    ).bind(await hashToken(token), now).first();
    if (session) return true;
  }
  // 2) A normal user session whose account is flagged as administrator.
  const user = await getWalletUser(request);
  if (isAdminUser(user)) return true;
  return Response.json({ error: 'Accès administrateur requis.' }, { status: 401 });
}

export function hasSameOrigin(request: Request) {
  const source = request.headers.get('origin') ?? request.headers.get('referer');
  if (!source) return false;
  try {
    return new URL(source).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export async function createUserSession(userId: string, request: Request) {
  const token = newSessionToken();
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    'INSERT INTO wallet_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
  ).bind(await hashToken(token), userId, now + SESSION_SECONDS, now).run();
  return userSessionCookie(token, request);
}

export async function createAdminSession(request: Request) {
  const token = newSessionToken();
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    'INSERT INTO admin_sessions (token_hash, expires_at, created_at) VALUES (?, ?, ?)',
  ).bind(await hashToken(token), now + SESSION_SECONDS, now).run();
  return adminSessionCookie(token, request);
}

export async function getPasswordRecord(userId: string) {
  return env.DB.prepare(
    'SELECT password_salt, password_hash, password_iterations FROM wallet_users WHERE id = ? LIMIT 1',
  )
    .bind(userId)
    .first<{ password_salt: string; password_hash: string; password_iterations: number }>();
}

export async function setUserPassword(userId: string, password: string) {
  const record = await hashPassword(password);
  await env.DB.prepare(
    'UPDATE wallet_users SET password_salt = ?, password_hash = ?, password_iterations = ? WHERE id = ?',
  )
    .bind(record.salt, record.hash, PASSWORD_ITERATIONS, userId)
    .run();
}

export async function getCurrentTokenHash(request: Request): Promise<string | null> {
  const token = getCookie(request, USER_COOKIE);
  return token ? hashToken(token) : null;
}

/** Revoke every session of the user, optionally keeping the current one. */
export async function invalidateUserSessions(userId: string, exceptTokenHash?: string | null) {
  if (exceptTokenHash) {
    await env.DB.prepare(
      'DELETE FROM wallet_sessions WHERE user_id = ? AND token_hash <> ?',
    )
      .bind(userId, exceptTokenHash)
      .run();
  } else {
    await env.DB.prepare('DELETE FROM wallet_sessions WHERE user_id = ?')
      .bind(userId)
      .run();
  }
}

export async function clearUserSession(request: Request) {
  const token = getCookie(request, USER_COOKIE);
  if (token) {
    await env.DB.prepare('DELETE FROM wallet_sessions WHERE token_hash = ?')
      .bind(await hashToken(token)).run();
  }
  return userSessionCookie('', request, 0);
}

export async function clearAdminSession(request: Request) {
  const token = getCookie(request, ADMIN_COOKIE);
  if (token) {
    await env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash = ?')
      .bind(await hashToken(token)).run();
  }
  return adminSessionCookie('', request, 0);
}

export async function getAdminAccessToken() {
  const bindings = env as unknown as Record<string, unknown>;
  const token = bindings.ADMIN_ACCESS_TOKEN;
  return typeof token === 'string' && token.length >= 32 ? token : null;
}

export async function verifyAdminAccessToken(candidate: string, expected: string) {
  const [candidateHash, expectedHash] = await Promise.all([
    hashToken(candidate),
    hashToken(expected),
  ]);
  let difference = 0;
  for (let index = 0; index < candidateHash.length; index += 1) {
    difference |= candidateHash.charCodeAt(index) ^ expectedHash.charCodeAt(index);
  }
  return difference === 0;
}
