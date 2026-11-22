import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

const area = () => {
  const data = {};
  return {
    data,
    get: async (key) => (key in data ? { [key]: data[key] } : {}),
    set: async (obj) => void Object.assign(data, obj),
    remove: async (key) => void delete data[key],
  };
};
const local = area();
const session = area();
const closed = [];
globalThis.browser = {
  storage: { local, session },
  tabs: { create: async () => ({ id: 9 }), remove: async (id) => void closed.push(id) },
};

let approved = false;
const json = (body) => ({ ok: true, status: 200, json: async () => body });
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.includes('/pins') && init.method === 'POST') return json({ id: 77, code: 'abcd' });
  if (url.endsWith('/pins/77')) return json({ authToken: approved ? 'plex-token' : null });
  if (url.endsWith('/user')) return json({ id: 1, username: 'me' });
  if (url.includes('/resources')) return json([{ provides: 'server', clientIdentifier: 's1', name: 'NAS', owned: true, accessToken: 'srv', connections: [] }]);
  throw new Error(`unexpected ${url}`);
};

const plex = await import('../src/lib/plex-service.js');
mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });

beforeEach(() => {
  for (const a of [local, session]) for (const k of Object.keys(a.data)) delete a.data[k];
  closed.length = 0;
  approved = false;
});

test('sign-in stays pending until the PIN is approved, then saves the account', async () => {
  assert.deepEqual(await plex.login(), { pending: true });
  assert.deepEqual(await plex.checkLogin(), { pending: true });
  assert.equal(local.data.plexAuth, undefined);

  approved = true;
  assert.deepEqual(await plex.checkLogin(), { pending: false, done: true });
  assert.equal(local.data.plexAuth.token, 'plex-token');
  assert.equal(local.data.plexAuth.servers[0].enabled, true);
  assert.equal(await plex.pendingLogin(), null);
  assert.deepEqual(closed, [9]);
});

test('a pending sign-in times out', async () => {
  await plex.login();
  mock.timers.tick(5 * 60 * 1000);
  approved = true;
  assert.deepEqual(await plex.checkLogin(), { pending: false, error: 'Plex sign-in timed out' });
  assert.equal(local.data.plexAuth, undefined);
});

test('checking or cancelling without a pending sign-in is harmless', async () => {
  assert.deepEqual(await plex.checkLogin(), { pending: false });
  await plex.login();
  await plex.cancelLogin();
  assert.deepEqual(await plex.checkLogin(), { pending: false });
});
