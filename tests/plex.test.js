import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describePlexItem, parsePlexGuids } from '../src/lib/plex.js';
import { parseTimelineRequest } from '../src/sources/plex-web.js';

test('new Plex agent Guid array', () => {
  const ids = parsePlexGuids({ guid: 'plex://show/5d9c', Guid: [{ id: 'imdb://tt2560140' }, { id: 'tmdb://1429' }, { id: 'tvdb://267440' }] });
  assert.deepEqual(ids.tvdb, [267440]);
  assert.deepEqual(ids.tmdb, [1429]);
  assert.deepEqual(ids.imdb, ['tt2560140']);
});

test('legacy and HAMA agent guids', () => {
  assert.deepEqual(parsePlexGuids({ guid: 'com.plexapp.agents.thetvdb://267440?lang=en' }).tvdb, [267440]);
  assert.equal(parsePlexGuids({ guid: 'com.plexapp.agents.hama://anidb-9541?lang=en' }).anidb, 9541);
  assert.deepEqual(parsePlexGuids({ guid: 'com.plexapp.agents.hama://tvdb3-81797?lang=en' }).tvdb, [81797]);
  assert.equal(parsePlexGuids({ guid: 'net.fribbtastic.coding.plex.myanimelist://16498?lang=en' }).mal, 16498);
});

test('describes an episode from episode + show metadata', () => {
  const ep = {
    type: 'episode', ratingKey: 42, grandparentRatingKey: 7, grandparentGuid: 'plex://show/abc',
    grandparentTitle: 'Attack on Titan', title: 'Smoke Signal', parentIndex: 3, index: 15, librarySectionTitle: 'Anime',
  };
  const show = { ratingKey: 7, title: 'Attack on Titan', year: 2013, Guid: [{ id: 'tvdb://267440' }] };
  const item = describePlexItem(ep, show);
  assert.equal(item.type, 'episode');
  assert.equal(item.season, 3);
  assert.equal(item.episode, 15);
  assert.equal(item.showKey, '7');
  assert.deepEqual(item.ids.tvdb, [267440]);
  assert.equal(item.library, 'Anime');
});

test('parses Plex Web timeline requests', () => {
  const url = 'https://10-0-0-5.abc123.plex.direct:32400/:/timeline?ratingKey=42&key=%2Flibrary%2Fmetadata%2F42&state=playing&time=600000&duration=1440000&X-Plex-Token=tok';
  assert.deepEqual(parseTimelineRequest(url), {
    source: 'plex-web',
    baseUrl: 'https://10-0-0-5.abc123.plex.direct:32400',
    token: 'tok',
    ratingKey: '42',
    state: 'playing',
    time: 600000,
    duration: 1440000,
    device: 'Plex Web',
  });
});

test('timeline token from header and proxied path prefix', () => {
  const e = parseTimelineRequest('https://media.example.com/plex/:/timeline?ratingKey=9&state=paused&time=1&duration=2', [
    { name: 'X-Plex-Token', value: 'hdr' },
  ]);
  assert.equal(e.token, 'hdr');
  assert.equal(e.baseUrl, 'https://media.example.com/plex');
});

test('ignores timeline requests without token or state', () => {
  assert.equal(parseTimelineRequest('https://x.plex.direct/:/timeline?ratingKey=1&state=playing'), null);
  assert.equal(parseTimelineRequest('https://x.plex.direct/library/metadata/1'), null);
});

test('genres come from the show for episodes and the item for movies', () => {
  const ep = { type: 'episode', ratingKey: 1, grandparentRatingKey: 2, index: 1, parentIndex: 1, Genre: [{ tag: 'Ignored' }] };
  assert.deepEqual(describePlexItem(ep, { ratingKey: 2, Genre: [{ tag: 'Anime' }, { tag: 'Action' }] }).genres, ['anime', 'action']);
  assert.deepEqual(describePlexItem({ type: 'movie', ratingKey: 3, Genre: [{ tag: 'Animation' }] }, null).genres, ['animation']);
  assert.deepEqual(describePlexItem({ type: 'movie', ratingKey: 4 }, null).genres, []);
});
