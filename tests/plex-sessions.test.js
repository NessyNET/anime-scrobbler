import assert from 'node:assert/strict';
import { test } from 'node:test';

const area = () => {
  const data = {};
  return {
    data,
    get: async (key) => (key in data ? { [key]: structuredClone(data[key]) } : {}),
    set: async (obj) => void Object.assign(data, structuredClone(obj)),
    remove: async (key) => void delete data[key],
  };
};
const local = area();
const session = area();
globalThis.browser = { storage: { local, session } };

let playing = [];
globalThis.fetch = async (url) => {
  assert.ok(String(url).endsWith('/status/sessions'));
  return { ok: true, status: 200, json: async () => ({ MediaContainer: { Metadata: playing } }) };
};

const { pollSessions } = await import('../src/sources/plex-sessions.js');

local.data.plexAuth = {
  token: 'acct',
  user: { id: 42 },
  servers: [{ id: 's1', name: 'NAS', owned: true, enabled: true, token: 'srv', activeUri: 'https://plex.test', connections: [] }],
};
const mine = { type: 'episode', ratingKey: 10, User: { id: '42' }, Player: { state: 'paused', title: 'TV' }, viewOffset: 5000, duration: 10000 };
const poll = async () => {
  const events = [];
  await pollSessions((e) => events.push(e));
  return events;
};

test('reports my sessions and skips other users and non-video items', async () => {
  playing = [mine, { ...mine, ratingKey: 11, User: { id: '7' } }, { ...mine, ratingKey: 12, type: 'track' }];
  assert.deepEqual(await poll(), [
    { source: 'plex-session', serverId: 's1', baseUrl: 'https://plex.test', token: 'srv', ratingKey: '10', state: 'paused', time: 5000, duration: 10000, device: 'TV' },
  ]);
});

test('a session that disappears is reported as stopped, using stored state only', async () => {
  playing = [];
  const events = await poll();
  assert.equal(events.length, 1);
  assert.equal(events[0].ratingKey, '10');
  assert.equal(events[0].state, 'stopped');
  assert.deepEqual(await poll(), [], 'reported once');
});
