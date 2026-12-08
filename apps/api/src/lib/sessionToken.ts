import crypto from 'node:crypto';

/** Self-contained demo sessions survive function restarts and instance changes. */
export function signSession(userId: string, expiresAt: string, secret: string): string {
  if (secret.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters');
  const payload = Buffer.from(JSON.stringify({ sub: userId, exp: Date.parse(expiresAt), nonce: crypto.randomBytes(16).toString('hex') })).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(`v1.${payload}`).digest('base64url');
  return `v1.${payload}.${signature}`;
}

export function verifySession(token: string, secret: string, now = Date.now()): string | null {
  if (secret.length < 32 || token.length > 1024) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1' || !parts.slice(1).every((part) => /^[\w-]+$/.test(part))) return null;
  const expected = crypto.createHmac('sha256', secret).update(`v1.${parts[1]}`).digest();
  const actual = Buffer.from(parts[2], 'base64url');
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (typeof payload.sub !== 'string' || typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= now) return null;
    return payload.sub;
  } catch {
    return null;
  }
}
