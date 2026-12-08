import assert from 'node:assert/strict';
import { it } from 'node:test';
import { signSession, verifySession } from '../src/lib/sessionToken.js';

const secret = 'test-only-stable-key-across-demo-instances';
it('validates signed sessions without storing server-side session state', () => {
  const token = signSession('user-1', new Date(20_000).toISOString(), secret);
  assert.equal(verifySession(token, secret, 10_000), 'user-1');
  assert.equal(verifySession(token, secret, 20_000), null);
  assert.equal(verifySession(token, 'a-different-test-secret-at-least-32-characters', 10_000), null);
  assert.equal(verifySession(token.replace('v1.', 'v2.'), secret, 10_000), null);
  assert.equal(verifySession(token + '.extra', secret, 10_000), null);
});

it('rejects forged identities, malformed tokens, and missing signing secrets', () => {
  const token = signSession('user-1', new Date(20_000).toISOString(), secret);
  const parts = token.split('.');
  parts[1] = Buffer.from(JSON.stringify({ sub: 'admin', exp: 20_000 })).toString('base64url');
  assert.equal(verifySession(parts.join('.'), secret, 10_000), null);
  for (const invalid of ['', 'v1.!.!', 'v1.e30.YQ', 'x'.repeat(1025)]) assert.equal(verifySession(invalid, secret), null);
  assert.throws(() => signSession('user-1', new Date(20_000).toISOString(), 'short'), /SESSION_SECRET/);
});
