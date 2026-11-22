import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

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
  tabs: { create: async () => ({ id: 5 }), remove: async (id) => void closed.push(id) },
};
globalThis.fetch = async () => ({
  ok: true,
  status: 200,
  headers: new Headers(),
  json: async () => ({ data: { Viewer: { id: 1, name: 'me' } } }),
});

const anilist = await import('../src/lib/anilist-service.js');
const PIN = 'https://anilist.co/api/v2/oauth/pin#access_token=abc&expires_in=3600';

beforeEach(() => {
  for (const a of [local, session]) for (const k of Object.keys(a.data)) delete a.data[k];
  closed.length = 0;
});

test('sign-in completes from the tab the extension opened', async () => {
  await anilist.login();
  assert.equal(await anilist.handleAuthRedirect(5, PIN), true);
  assert.equal(local.data.anilistAuth.token, 'abc');
  assert.equal(await anilist.pendingLogin(), null);
  assert.deepEqual(closed, [5]);
});

test('a token from any other tab is ignored', async () => {
  await anilist.login();
  assert.equal(await anilist.handleAuthRedirect(6, PIN), false);
  assert.equal(local.data.anilistAuth, undefined);
  assert.ok(await anilist.pendingLogin(), 'login stays pending for the real tab');
});

test('nothing is accepted when no login is pending', async () => {
  assert.equal(await anilist.handleAuthRedirect(5, PIN), false);
  assert.equal(local.data.anilistAuth, undefined);
});
