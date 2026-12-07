// LendFlow LMS — single-admin authentication (no external libraries).
//
//   Passwords: scrypt (node:crypto) with a random 16-byte salt per user.
//   Tokens:    base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload, SESSION_SECRET)),
//              valid for 12 hours. Stateless: logging out discards the token on the client;
//              changing SESSION_SECRET invalidates every issued token.
//
// Never log passwords, hashes, secrets or tokens.

import crypto from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import type { CorsOptions } from 'cors';
import type { Db } from './db.js';

export const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const LOGIN_FAIL_LIMIT = 5;
const LOGIN_FAIL_WINDOW_MS = 15 * 60 * 1000;
const MIN_SECRET_LENGTH = 32;
const MIN_PASSWORD_LENGTH = 8;

// Routes reachable without a token (paths relative to the /api mount).
const PUBLIC_API_PATHS = new Set(['/auth/login', '/health']);

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

interface AppUserRow {
  id: number;
  username: string;
  password_hash: string;
  created_at?: string;
}

export interface AuthUser {
  id: number;
  username: string;
}

// ---------------------------------------------------------------------------
// Password hashing
// ---------------------------------------------------------------------------

function scrypt(password: string, salt: Buffer, keylen: number, N: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, { N, r, p, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key)
    );
  });
}

/** Format: scrypt$N$r$p$<salt base64>$<hash base64> */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT_KEYLEN, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, Number(n), Number(r), Number(p));
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// Used when the username does not exist, so an unknown user costs the same scrypt time.
let dummyHashPromise: Promise<string> | null = null;
const getDummyHash = () => (dummyHashPromise ??= hashPassword(crypto.randomBytes(24).toString('base64')));

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

function getSecret(): string {
  const secret = process.env.SESSION_SECRET?.trim() ?? '';
  if (secret.length < MIN_SECRET_LENGTH) throw new Error('SESSION_SECRET is not configured');
  return secret;
}

const sign = (payloadB64: string) =>
  crypto.createHmac('sha256', getSecret()).update(payloadB64).digest('base64url');

export function createToken(user: AuthUser, now = Date.now()): { token: string; expiresAt: number } {
  const expiresAt = now + TOKEN_TTL_MS;
  const payloadB64 = Buffer.from(JSON.stringify({ sub: user.id, u: user.username, exp: expiresAt })).toString('base64url');
  return { token: `${payloadB64}.${sign(payloadB64)}`, expiresAt };
}

export function verifyToken(token: string, now = Date.now()): AuthUser | null {
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
  const payloadB64 = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1), 'base64url');
  const expected = Buffer.from(sign(payloadB64), 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (typeof payload?.exp !== 'number' || payload.exp <= now) return null;
    if (!Number.isInteger(payload.sub) || typeof payload.u !== 'string') return null;
    return { id: payload.sub, username: payload.u };
  } catch {
    return null;
  }
}

function bearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : null;
}

// ---------------------------------------------------------------------------
// Startup: config check + first admin
// ---------------------------------------------------------------------------

/**
 * Ensures login can work. Throws (server must not start) when SESSION_SECRET is missing,
 * or when no user exists and ADMIN_USERNAME / ADMIN_PASSWORD are missing.
 * Creates the admin only when app_users is empty; never overwrites an existing user.
 */
export async function ensureAdminUser(db: Db): Promise<void> {
  const problems: string[] = [];
  const secret = process.env.SESSION_SECRET?.trim() ?? '';
  if (!secret) problems.push('SESSION_SECRET is missing');
  else if (secret.length < MIN_SECRET_LENGTH) problems.push(`SESSION_SECRET must be at least ${MIN_SECRET_LENGTH} characters`);

  const count = Number((await db.query<{ n: string }>('SELECT COUNT(*)::text AS n FROM app_users')).rows[0]?.n ?? 0);

  if (count === 0) {
    const username = process.env.ADMIN_USERNAME?.trim() ?? '';
    const password = process.env.ADMIN_PASSWORD ?? '';
    if (!username) problems.push('ADMIN_USERNAME is missing (needed to create the first admin user)');
    if (!password) problems.push('ADMIN_PASSWORD is missing (needed to create the first admin user)');
    else if (password.length < MIN_PASSWORD_LENGTH) problems.push(`ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters`);
    if (problems.length) throw new Error(configMessage(problems));

    await db.query(
      `INSERT INTO app_users (username, password_hash) VALUES ($1, $2) ON CONFLICT (username) DO NOTHING`,
      [username, await hashPassword(password)]
    );
    console.log('Auth: created the admin user from ADMIN_USERNAME / ADMIN_PASSWORD.');
  } else if (problems.length) {
    throw new Error(configMessage(problems));
  }
}

function configMessage(problems: string[]): string {
  return (
    'Login is not configured:\n  - ' +
    problems.join('\n  - ') +
    '\nSet these in server/.env (see README "Security / login"). Generate a secret with:\n' +
    `  node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
  );
}

// ---------------------------------------------------------------------------
// Failed-login rate limiter (in memory, per IP)
// ---------------------------------------------------------------------------

const failedLogins = new Map<string, { count: number; resetAt: number }>();

function isLockedOut(ip: string, now: number): number {
  const entry = failedLogins.get(ip);
  if (!entry || entry.resetAt <= now) return 0;
  return entry.count >= LOGIN_FAIL_LIMIT ? entry.resetAt - now : 0;
}

function recordFailure(ip: string, now: number): void {
  if (failedLogins.size > 10_000) {
    for (const [k, v] of failedLogins) if (v.resetAt <= now) failedLogins.delete(k);
  }
  const entry = failedLogins.get(ip);
  if (!entry || entry.resetAt <= now) failedLogins.set(ip, { count: 1, resetAt: now + LOGIN_FAIL_WINDOW_MS });
  else entry.count += 1;
}

// ---------------------------------------------------------------------------
// Express wiring
// ---------------------------------------------------------------------------

/** CORS: only origins listed in ALLOWED_ORIGIN (comma separated). Same-origin needs no CORS. */
export function corsOptions(): CorsOptions {
  const allowed = new Set(
    (process.env.ALLOWED_ORIGIN ?? '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );
  return {
    origin: (origin, cb) => cb(null, !origin || allowed.has(origin)),
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600,
  };
}

/** Every /api route needs a valid Bearer token, except login and health. */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'OPTIONS' || PUBLIC_API_PATHS.has(req.path)) {
    next();
    return;
  }
  const token = bearerToken(req);
  const user = token ? verifyToken(token) : null;
  if (!user) {
    res.status(401).json({ error: 'Please sign in to continue.' });
    return;
  }
  res.locals.user = user;
  next();
}

const INVALID_LOGIN = 'Invalid username or password.';

export function registerAuthRoutes(app: Express, getDb: () => Promise<Db>): void {
  app.post('/api/auth/login', async (req, res) => {
    const now = Date.now();
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const retryMs = isLockedOut(ip, now);
    if (retryMs > 0) {
      res.setHeader('Retry-After', String(Math.ceil(retryMs / 1000)));
      res.status(429).json({ error: `Too many failed sign-in attempts. Try again in ${Math.ceil(retryMs / 60000)} minute(s).` });
      return;
    }

    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    try {
      const db = await getDb();
      const row = username
        ? (await db.query<AppUserRow>('SELECT id, username, password_hash FROM app_users WHERE username = $1', [username])).rows[0]
        : undefined;
      // Always run scrypt so a wrong username and a wrong password take the same time.
      const ok = await verifyPassword(password, row?.password_hash ?? (await getDummyHash()));
      if (!row || !ok || !password) {
        recordFailure(ip, now);
        res.status(401).json({ error: INVALID_LOGIN });
        return;
      }
      failedLogins.delete(ip);
      const { token, expiresAt } = createToken({ id: row.id, username: row.username }, now);
      res.json({ token, expires_at: new Date(expiresAt).toISOString(), user: { id: row.id, username: row.username } });
    } catch (err) {
      console.error('Login error:', (err as Error)?.message ?? 'unknown');
      res.status(500).json({ error: 'Sign-in failed. Please try again.' });
    }
  });

  app.get('/api/auth/me', async (_req, res) => {
    try {
      const user = res.locals.user as AuthUser;
      const db = await getDb();
      const row = (await db.query<AppUserRow>('SELECT id, username, created_at FROM app_users WHERE id = $1', [user.id])).rows[0];
      if (!row) {
        res.status(401).json({ error: 'Please sign in to continue.' });
        return;
      }
      res.json({ user: { id: row.id, username: row.username, created_at: row.created_at } });
    } catch (err) {
      console.error('Auth me error:', (err as Error)?.message ?? 'unknown');
      res.status(500).json({ error: 'Failed to load the signed-in user' });
    }
  });
}
