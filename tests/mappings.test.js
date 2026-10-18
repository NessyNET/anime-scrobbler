import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildMappingIndex, parseAnimeListsXml, resolveIds } from '../src/lib/mappings.js';

const xml = readFileSync(new URL('./fixtures/anime-list.xml', import.meta.url), 'utf8');
const fribb = JSON.parse(readFileSync(new URL('./fixtures/fribb.json', import.meta.url), 'utf8'));
const index = buildMappingIndex(parseAnimeListsXml(xml), fribb);
const first = (ids) => resolveIds(index, ids)[0];

test('parses entries, offsets and regular-episode mappings only', () => {
  const entries = parseAnimeListsXml(xml);
  assert.equal(entries.length, 7);
  const aot3b = entries.find((e) => e.anidb === 14444);
  assert.equal(aot3b.tvdbSeason, 3);
  assert.equal(aot3b.tvdbOffset, 12);
  assert.equal(entries.find((e) => e.anidb === 9541).maps.length, 0, 'anidbseason=0 ignored');
  assert.deepEqual(entries.find((e) => e.anidb === 12).maps[0].pairs, [[9, 1], [18, 2]]);
  assert.equal(entries.find((e) => e.anidb === 69).tvdbSeason, 'a');
  assert.equal(entries.find((e) => e.anidb === 7).tvdb, null);
});

test('TVDB season split across cours uses the episode offset', () => {
  assert.deepEqual(first({ tvdb: [267440], season: 3, episode: 5 }), { anilistId: 99147, episode: 5, via: 'tvdb-season' });
  assert.deepEqual(first({ tvdb: [267440], season: 3, episode: 15 }), { anilistId: 104578, episode: 3, via: 'tvdb-season' });
});

test('TMDB ids resolve through tmdbtv/tmdbseason/tmdboffset', () => {
  assert.deepEqual(first({ tmdb: [1429], season: 3, episode: 13 }), { anilistId: 104578, episode: 1, via: 'tmdb-season' });
});

test('explicit episode pair and range mappings win', () => {
  assert.deepEqual(first({ tvdb: [72070], season: 0, episode: 2 }), { anilistId: 59, episode: 18, via: 'tvdb-mapping' });
  assert.deepEqual(first({ tvdb: [1000], season: 2, episode: 4 }), { anilistId: 5000, episode: 16, via: 'tvdb-mapping' });
});

test('absolute-numbered shows use the absolute episode', () => {
  assert.deepEqual(first({ tvdb: [81797], season: 21, episode: 50, absolute: 1000 }), { anilistId: 21, episode: 1000, via: 'tvdb-absolute' });
});

test('HAMA AniDB ids map directly', () => {
  assert.deepEqual(first({ anidb: 14444, season: 1, episode: 4 }), { anilistId: 104578, episode: 4, via: 'anidb' });
});

test('falls back to Fribb season mapping', () => {
  assert.deepEqual(first({ tvdb: [2000], season: 2, episode: 3 }), { anilistId: 777, episode: 3, via: 'tvdb-fribb' });
});

test('movies resolve by TMDB or IMDb', () => {
  assert.equal(first({ isMovie: true, tmdb: [128] }).anilistId, 164);
  assert.equal(first({ isMovie: true, imdb: ['tt0119698'] }).anilistId, 164);
});

test('unknown show yields nothing', () => {
  assert.deepEqual(resolveIds(index, { tvdb: [1], season: 1, episode: 1 }), []);
});
