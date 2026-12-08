import assert from 'node:assert/strict';
import { after, beforeEach, it } from 'node:test';
import { api, post, resetApiSession } from '../src/lib/api.js';

const originalFetch = globalThis.fetch;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
beforeEach(() => {
  resetApiSession();
  Object.defineProperty(globalThis, 'window', { value: new EventTarget(), configurable: true });
});
after(() => {
  globalThis.fetch = originalFetch;
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else Reflect.deleteProperty(globalThis, 'window');
});

it('shares concurrent reads and caches the directory until a mutation or account switch', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ users: [] }); };
  await Promise.all([api('/directory'), api('/directory')]);
  assert.equal(calls, 1);
  await api('/directory');
  assert.equal(calls, 1);
  await post('/employees', {});
  await api('/directory');
  assert.equal(calls, 3);
  resetApiSession();
  await api('/directory');
  assert.equal(calls, 4);
});

it('ignores stale unauthorized requests from a previous login', async () => {
  let finish!: (response: Response) => void;
  globalThis.fetch = () => new Promise<Response>((resolve) => { finish = resolve; });
  let expired = 0;
  window.addEventListener('auth:expired', () => expired++);
  const oldRequest = api('/notifications');
  resetApiSession();
  finish(Response.json({ message: 'Please sign in' }, { status: 401 }));
  await assert.rejects(oldRequest);
  assert.equal(expired, 0);
  globalThis.fetch = async () => Response.json({ message: 'Please sign in' }, { status: 401 });
  await assert.rejects(api('/notifications'));
  assert.equal(expired, 1);
});

it('does not log out on server failures or keep failed requests in the read cache', async () => {
  let calls = 0;
  let expired = 0;
  window.addEventListener('auth:expired', () => expired++);
  globalThis.fetch = async () => {
    calls++;
    return calls === 1 ? Response.json({ message: 'Try again' }, { status: 503 }) : Response.json({ ok: true });
  };
  await assert.rejects(api('/leads'));
  assert.deepEqual(await api('/leads'), { ok: true });
  assert.equal(calls, 2);
  assert.equal(expired, 0);
});
