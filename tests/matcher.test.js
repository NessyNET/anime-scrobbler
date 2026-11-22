import assert from 'node:assert/strict';
import { test } from 'node:test';
import { looksLikeAnime, matchItem, normalizeEpisode, overrideKey } from '../src/lib/matcher.js';
import { similarity } from '../src/lib/titles.js';

const sequel = (id, format = 'TV', year = 2020) => ({
  relationType: 'SEQUEL',
  node: { id, type: 'ANIME', format, startDate: { year } },
});

const MEDIA = {
  1: { id: 1, format: 'TV', episodes: 12, title: { romaji: 'Kimetsu no Yaiba', english: 'Demon Slayer' }, startDate: { year: 2019 }, relations: { edges: [sequel(9, 'MOVIE', 2020), sequel(2, 'TV', 2021)] } },
  2: { id: 2, format: 'TV', episodes: 11, title: { romaji: 'Kimetsu no Yaiba: Yuukaku-hen' }, startDate: { year: 2021 }, relations: { edges: [sequel(3)] } },
  3: { id: 3, format: 'TV', episodes: null, title: { romaji: 'Kimetsu no Yaiba 3' }, startDate: { year: 2023 }, relations: { edges: [] } },
  9: { id: 9, format: 'MOVIE', episodes: 1, title: { romaji: 'Mugen Ressha-hen' }, startDate: { year: 2020 }, relations: { edges: [] } },
};
const getMedia = async (id) => MEDIA[id];
const search = async () => [MEDIA[2], MEDIA[1]];

const baseItem = {
  type: 'episode', title: 'Demon Slayer: Kimetsu no Yaiba', showGuid: 'plex://show/ds', showKey: '5',
  season: 1, episode: 3, year: 2019, ids: { tvdb: [], tmdb: [], imdb: [] },
};

test('episode overflow walks the TV sequel chain, skipping movies', async () => {
  const r = await normalizeEpisode(getMedia, MEDIA[1], 20);
  assert.equal(r.media.id, 2);
  assert.equal(r.episode, 8);
  const r2 = await normalizeEpisode(getMedia, MEDIA[1], 26);
  assert.equal(r2.media.id, 3);
  assert.equal(r2.episode, 3);
});

test('manual override wins and applies the offset', async () => {
  const overrides = { [overrideKey(baseItem)]: { anilistId: 2, offset: 0 } };
  const r = await matchItem({ ...baseItem, episode: 4 }, { index: null, getMedia, search, overrides });
  assert.equal(r.media.id, 2);
  assert.equal(r.via, 'manual');
});

test('title search fallback picks best title, walks to season N', async () => {
  const r1 = await matchItem(baseItem, { index: null, getMedia, search });
  assert.equal(r1.media.id, 1);
  assert.equal(r1.via, 'title-search');
  const r2 = await matchItem({ ...baseItem, season: 2, episode: 2 }, { index: null, getMedia, search });
  assert.equal(r2.media.id, 2);
  assert.equal(r2.episode, 2);
});

test('title fallback can be disabled and rejects poor matches', async () => {
  assert.equal(await matchItem(baseItem, { index: null, getMedia, search, titleFallback: false }), null);
  const r = await matchItem({ ...baseItem, title: 'Breaking Bad' }, { index: null, getMedia, search });
  assert.equal(r, null);
});

test('id mapping is used before title search', async () => {
  const index = {
    malToAnilist: {}, anidbToAnilist: { 50: 2 }, byTvdb: {}, byTmdbTv: {}, anime: {},
    tmdbMovie: {}, imdb: {}, fribbTvdb: {}, fribbTmdbTv: {},
  };
  const r = await matchItem({ ...baseItem, ids: { ...baseItem.ids, anidb: 50 } }, { index, getMedia, search: async () => assert.fail('no search') });
  assert.equal(r.media.id, 2);
  assert.equal(r.confidence, 'high');
});

test('similarity basics', () => {
  assert.equal(similarity('Attack on Titan', 'attack on titan!'), 1);
  assert.ok(similarity('Shingeki no Kyojin', 'Shingeki no Kyojin Season 2') > 0.7);
  assert.ok(similarity('Breaking Bad', 'Kimetsu no Yaiba') < 0.3);
});

test('subtitle-only title match is low confidence', async () => {
  const r = await matchItem(baseItem, { index: null, getMedia, search });
  assert.equal(r.confidence, 'low');
  const exact = await matchItem({ ...baseItem, title: 'Kimetsu no Yaiba' }, { index: null, getMedia, search });
  assert.equal(exact.confidence, 'medium');
});

test('looksLikeAnime checks Plex genres', () => {
  assert.equal(looksLikeAnime({ genres: ['action', 'anime'] }), true);
  assert.equal(looksLikeAnime({ genres: ['animation'] }), true);
  assert.equal(looksLikeAnime({ genres: ['drama'] }), false);
  assert.equal(looksLikeAnime({}), false);
});

test('title search is skipped when the fallback is not allowed', async () => {
  let searched = false;
  const deps = { index: null, getMedia, search: async () => ((searched = true), [MEDIA[1]]), titleFallback: false };
  assert.equal(await matchItem(baseItem, deps), null);
  assert.equal(searched, false);
});
