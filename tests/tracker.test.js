import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

// Minimal extension API and network fakes; tracker.js binds to them on import.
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
globalThis.browser = {
  storage: { local, session },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
  runtime: { sendMessage: async () => {}, getURL: (p) => p },
  notifications: { create: async () => {} },
};

const net = { anilist: 'ok', anilistCalls: 0, plexCalls: 0 };
const json = (status, body) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });
globalThis.fetch = async (url, init) => {
  url = String(url);
  if (url.startsWith('https://plex.test/identity')) return json(200, { MediaContainer: { machineIdentifier: 'srv1' } });
  if (url.includes('/library/metadata/10')) {
    net.plexCalls++;
    return json(200, { MediaContainer: { Metadata: [{ type: 'episode', ratingKey: 10, grandparentRatingKey: 7, grandparentTitle: 'Show', parentIndex: 1, index: 1 }] } });
  }
  if (url.includes('/library/metadata/7')) return json(200, { MediaContainer: { Metadata: [{ ratingKey: 7, title: 'Show', guid: 'anilist://21' }] } });
  if (url.startsWith('https://graphql.anilist.co')) {
    net.anilistCalls++;
    if (net.anilist === 'down') return json(500, { errors: [{ message: 'boom' }] });
    if (net.anilist === 'revoked') return json(401, { errors: [{ message: 'Invalid token' }] });
    if (init.body.includes('SaveMediaListEntry')) return json(200, { data: { SaveMediaListEntry: { status: 'CURRENT', progress: 1 } } });
    return json(200, { data: { Media: { id: 21, episodes: 12, title: { userPreferred: 'Show' }, relations: { edges: [] }, mediaListEntry: null } } });
  }
  return json(404, {}); // mapping downloads etc.
};

const tracker = await import('../src/tracker.js');
const event = (over = {}) => ({ source: 'plex-web', baseUrl: 'https://plex.test', token: 't', ratingKey: '10', state: 'playing', time: 90, duration: 100, ...over });
const current = async () => (await tracker.allSessions())[0];

mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });

beforeEach(async () => {
  for (const s of await tracker.allSessions()) await tracker.dismiss(s.key);
  for (const k of Object.keys(local.data)) delete local.data[k];
  local.data.anilistAuth = { token: 'tok', expiresAt: null, user: { scoreFormat: 'POINT_10', fetchedAt: Date.now() } };
  local.data.settings = { notifications: false };
  Object.assign(net, { anilist: 'ok', anilistCalls: 0, plexCalls: 0 });
});

test('scrobbles once past the threshold and not again', async () => {
  await tracker.handlePlayback(event({ time: 10 }));
  assert.equal((await current()).status, 'watching');
  await tracker.handlePlayback(event());
  assert.equal((await current()).status, 'scrobbled');
  const calls = net.anilistCalls;
  await tracker.handlePlayback(event({ time: 95 }));
  assert.equal(net.anilistCalls, calls);
  assert.equal(local.data.history.length, 1);
});

test('failed syncs back off instead of retrying on every event', async () => {
  await tracker.handlePlayback(event({ time: 10 })); // resolve while AniList is up
  net.anilist = 'down';
  await tracker.handlePlayback(event());
  assert.equal((await current()).status, 'error');
  const calls = net.anilistCalls;

  await tracker.handlePlayback(event({ time: 91 }));
  mock.timers.tick(20_000);
  await tracker.handlePlayback(event({ time: 92 }));
  assert.equal(net.anilistCalls, calls, 'no requests during the 30 s backoff');

  mock.timers.tick(15_000);
  await tracker.handlePlayback(event({ time: 93 }));
  assert.ok(net.anilistCalls > calls, 'retries once the backoff has passed');
  assert.equal((await current()).failures, 2);

  net.anilist = 'ok';
  mock.timers.tick(61_000);
  await tracker.handlePlayback(event({ time: 94 }));
  const s = await current();
  assert.equal(s.status, 'scrobbled');
  assert.equal(s.retryAt, undefined);
});

test('"Sync now" bypasses the backoff', async () => {
  await tracker.handlePlayback(event({ time: 10 }));
  net.anilist = 'down';
  await tracker.handlePlayback(event());
  net.anilist = 'ok';
  await tracker.scrobbleNow((await current()).key);
  assert.equal((await current()).status, 'scrobbled');
});

test('a revoked AniList token signs the user out', async () => {
  await tracker.handlePlayback(event({ time: 10 }));
  net.anilist = 'revoked';
  await tracker.handlePlayback(event());
  const s = await current();
  assert.equal(s.status, 'error');
  assert.match(s.message, /Reconnect/);
  assert.equal(local.data.anilistAuth, undefined);
});

test('a failing Plex lookup backs off too', async () => {
  const bad = event({ ratingKey: '99' });
  await tracker.handlePlayback(bad);
  assert.equal((await current()).status, 'error');
  assert.ok((await current()).retryAt > Date.now());
});

test('the same playback seen by Plex Web and the session poll is one session', async () => {
  await tracker.handlePlayback(event({ time: 10 }));
  await tracker.handlePlayback(event({ source: 'plex-session', serverId: 'srv1', baseUrl: 'https://10-0-0-2.abc.plex.direct:32400', time: 20 }));
  const all = await tracker.allSessions();
  assert.equal(all.length, 1);
  assert.equal(all[0].key, 'srv1|10');
  assert.equal(all[0].time, 20);
});

test('an unreachable identity endpoint falls back to keying by address', async () => {
  await tracker.handlePlayback(event({ baseUrl: 'https://other.test', time: 10 }));
  assert.equal((await current()).key, 'https://other.test|10');
});
