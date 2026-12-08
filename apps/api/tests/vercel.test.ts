import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, it } from 'node:test';
import type { Server } from 'node:http';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solaros-vercel-test-'));
process.env.VERCEL = '1';
process.env.DATA_DIR = dataDir;
process.env.LOG_SILENT = 'true';
process.env.SESSION_SECRET = 'solaros-test-only-secret-not-for-deployment';
delete process.env.COOKIE_SECURE;

// Import the actual deployed entry point with an empty database directory.
const { default: app } = await import('../../../api/index.js');
let server: Server;
let base: string;

before(() => {
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

it('serves the API after a cold start without a pre-existing database', async () => {
  const health = await fetch(`${base}/api/v1/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true, demoMode: true });
  assert.equal(health.headers.get('cache-control'), 'private, no-store');

  const accounts = await fetch(`${base}/api/v1/auth/demo-accounts`).then((r) => r.json());
  assert.ok(accounts.accounts.some((account: { email: string }) => account.email === 'admin@solaros.example'));
});

it('logs in and reuses the secure session cookie across function requests', async () => {
  const login = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@solaros.example', password: 'Demo@123' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')!;
  assert.match(cookie, /; Secure/i);
  assert.match(cookie, /; HttpOnly/i);

  // Simulate another instance/cold start with fresh data and no login session rows.
  const { replaceDb } = await import('../src/db/store.js');
  const { buildSeedDb } = await import('../src/seed/seed.js');
  replaceDb(buildSeedDb());

  const me = await fetch(`${base}/api/v1/auth/me`, { headers: { cookie: cookie.split(';')[0] } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user.email, 'admin@solaros.example');

  const tampered = await fetch(`${base}/api/v1/auth/me`, { headers: { cookie: cookie.split(';')[0] + 'x' } });
  assert.equal(tampered.status, 401);

  const logout = await fetch(`${base}/api/v1/auth/logout`, { method: 'POST', headers: { cookie: cookie.split(';')[0] } });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie')!, /solar_sid=;/);
});

it('returns JSON for unknown API paths instead of frontend HTML', async () => {
  for (const route of ['/api/missing', '/api/v1/missing']) {
    const response = await fetch(`${base}${route}`);
    assert.ok(response.status === 401 || response.status === 404);
    assert.match(response.headers.get('content-type')!, /application\/json/);
  }
});
