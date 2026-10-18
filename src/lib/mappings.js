// ID mapping between Plex metadata providers (TVDB / TMDB / IMDb / AniDB)
// and AniList.
//
// Two community datasets are combined:
//  * Anime-Lists `anime-list-master.xml`: maps every AniDB entry onto a
//    TVDB/TMDB show + season + episode offset (this is what resolves
//    "TVDB season 3 episode 15" to "the second cour of AoT season 3").
//  * Fribb `anime-list-full.json`: maps AniDB / TMDB / IMDb / TVDB ids to
//    AniList ids.
//
// Everything in this module is pure so it can be unit tested in Node.

export const ANIME_LISTS_URL =
  'https://raw.githubusercontent.com/Anime-Lists/anime-lists/master/anime-list-master.xml';
export const FRIBB_URL = 'https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-full.json';
export const MAPPINGS_FORMAT = 1;

const ATTR_RE = /([\w-]+)="([^"]*)"/g;

function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(ATTR_RE)) out[m[1]] = decodeEntities(m[2]);
  return out;
}

function decodeEntities(s) {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

const intOrNull = (v) => (v != null && /^-?\d+$/.test(v.trim()) ? Number(v) : null);
const seasonValue = (v) => (v === 'a' ? 'a' : intOrNull(v));
const idList = (v) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

// `;1-1;2-2;7-8+9;` -> [[1,1],[2,2],[7,8],[7,9]]  (anidb ep -> tvdb ep)
function parsePairs(text) {
  const pairs = [];
  for (const part of text.split(';')) {
    const m = /^(\d+)-([\d+]+)$/.exec(part.trim());
    if (!m) continue;
    for (const tv of m[2].split('+')) {
      const tvEp = Number(tv);
      if (tvEp > 0) pairs.push([Number(m[1]), tvEp]);
    }
  }
  return pairs;
}

/**
 * Parse anime-list-master.xml into compact entries. Regex based on purpose:
 * DOMParser is unavailable in Chromium service workers.
 */
export function parseAnimeListsXml(xml) {
  const entries = [];
  const animeRe = /<anime\s([^>]*?)(\/>|>([\s\S]*?)<\/anime>)/g;
  for (const m of xml.matchAll(animeRe)) {
    const a = attrs(m[1]);
    const anidb = intOrNull(a.anidbid);
    if (anidb == null) continue;
    const body = m[3] ?? '';
    const maps = [];
    const mapRe = /<mapping\s([^>]*?)(?:\/>|>([^<]*)<\/mapping>)/g;
    for (const mm of body.matchAll(mapRe)) {
      const ma = attrs(mm[1]);
      // anidbseason 0 are AniDB specials; AniList tracks those as separate
      // entries so they are not useful for reverse lookups.
      if (ma.anidbseason !== '1') continue;
      const tvdbSeason = intOrNull(ma.tvdbseason);
      if (tvdbSeason == null) continue;
      const map = { s: tvdbSeason };
      const start = intOrNull(ma.start);
      const end = intOrNull(ma.end);
      if (start != null && end != null) {
        map.start = start;
        map.end = end;
        map.offset = intOrNull(ma.offset) ?? 0;
      }
      const pairs = parsePairs(mm[2] ?? '');
      if (pairs.length) map.pairs = pairs;
      if (map.pairs || map.start != null) maps.push(map);
    }
    const name = /<name>([^<]*)<\/name>/.exec(body)?.[1];
    entries.push({
      anidb,
      name: name ? decodeEntities(name) : undefined,
      tvdb: intOrNull(a.tvdbid),
      tvdbSeason: seasonValue(a.defaulttvdbseason),
      tvdbOffset: intOrNull(a.episodeoffset) ?? 0,
      tmdbTv: intOrNull(a.tmdbtv),
      tmdbSeason: seasonValue(a.tmdbseason),
      tmdbOffset: intOrNull(a.tmdboffset) ?? 0,
      tmdbMovie: idList(a.tmdbid).map(Number).filter(Number.isFinite),
      imdb: idList(a.imdbid),
      maps,
    });
  }
  return entries;
}

function push(index, key, value) {
  if (key == null) return;
  const list = (index[key] ??= []);
  if (!list.includes(value)) list.push(value);
}

/** Build the lookup tables persisted in IndexedDB. */
export function buildMappingIndex(xmlEntries, fribb) {
  const anidbToAnilist = {};
  const malToAnilist = {};
  const tmdbMovie = {};
  const imdb = {};
  const fribbTvdb = {};
  const fribbTmdbTv = {};

  for (const e of fribb) {
    const al = e.anilist_id;
    if (!al) continue;
    if (e.anidb_id) anidbToAnilist[e.anidb_id] = al;
    if (e.mal_id) malToAnilist[e.mal_id] = al;
    for (const id of e.themoviedb_id?.movie ?? []) push(tmdbMovie, id, al);
    for (const id of e.imdb_id ?? []) push(imdb, id, al);
    const season = e.season ?? {};
    if (e.tvdb_id) push(fribbTvdb, e.tvdb_id, [season.tvdb ?? 1, al]);
    if (e.themoviedb_id?.tv) push(fribbTmdbTv, e.themoviedb_id.tv, [season.tmdb ?? 1, al]);
  }

  const anime = {};
  const byTvdb = {};
  const byTmdbTv = {};
  for (const e of xmlEntries) {
    anime[e.anidb] = e;
    push(byTvdb, e.tvdb, e.anidb);
    push(byTmdbTv, e.tmdbTv, e.anidb);
    // The XML also carries movie ids; fill gaps in Fribb's coverage.
    const al = anidbToAnilist[e.anidb];
    if (al) {
      for (const id of e.tmdbMovie) push(tmdbMovie, id, al);
      for (const id of e.imdb) push(imdb, id, al);
    }
  }

  return {
    format: MAPPINGS_FORMAT,
    anime,
    byTvdb,
    byTmdbTv,
    anidbToAnilist,
    malToAnilist,
    tmdbMovie,
    imdb,
    fribbTvdb,
    fribbTmdbTv,
  };
}

/**
 * Map a provider show + season + episode onto an AniDB entry + episode.
 *
 * @param {object} index    result of buildMappingIndex
 * @param {'tvdb'|'tmdb'} provider
 * @param {number} showId
 * @param {number} season   Plex season number (0 = specials)
 * @param {number} episode  episode number within the season
 * @param {number} [absolute] absolute episode number, for shows mapped with season "a"
 * @returns {{anidb:number, episode:number, via:string}|null}
 */
export function mapProviderEpisode(index, provider, showId, season, episode, absolute) {
  const ids = (provider === 'tvdb' ? index.byTvdb : index.byTmdbTv)[showId];
  if (!ids?.length) return null;
  const entries = ids.map((id) => index.anime[id]).filter(Boolean);
  const seasonKey = provider === 'tvdb' ? 'tvdbSeason' : 'tmdbSeason';
  const offsetKey = provider === 'tvdb' ? 'tvdbOffset' : 'tmdbOffset';

  // 1. Explicit episode mappings (TVDB only; the XML has no TMDB mapping lists).
  if (provider === 'tvdb') {
    for (const e of entries) {
      for (const map of e.maps) {
        if (map.s !== season) continue;
        const pair = map.pairs?.find(([, tv]) => tv === episode);
        if (pair) return { anidb: e.anidb, episode: pair[0], via: 'mapping' };
        if (map.start != null) {
          const anidbEp = episode - map.offset;
          if (anidbEp >= map.start && anidbEp <= map.end) {
            return { anidb: e.anidb, episode: anidbEp, via: 'mapping' };
          }
        }
      }
    }
  }

  // 2. Default season with episode offset: pick the entry whose offset is
  //    the largest one still below the episode (later cours start later).
  const pick = (candidates, ep) => {
    let best = null;
    for (const e of candidates) {
      const local = ep - e[offsetKey];
      if (local < 1) continue;
      if (!best || e[offsetKey] > best[offsetKey]) best = e;
    }
    return best ? { anidb: best.anidb, episode: ep - best[offsetKey] } : null;
  };

  const seasonal = pick(
    entries.filter((e) => e[seasonKey] === season),
    episode,
  );
  if (seasonal) return { ...seasonal, via: 'season' };

  // 3. Absolute-numbered shows (One Piece, Detective Conan, ...).
  if (season !== 0) {
    const abs = pick(
      entries.filter((e) => e[seasonKey] === 'a'),
      absolute ?? episode,
    );
    if (abs) return { ...abs, via: 'absolute' };
  }
  return null;
}

/**
 * Resolve Plex provider ids to candidate AniList ids, best first.
 * Each candidate: { anilistId, episode, via }
 */
export function resolveIds(index, ids) {
  const out = [];
  const add = (anilistId, episode, via) => {
    if (anilistId && !out.some((c) => c.anilistId === anilistId)) out.push({ anilistId, episode, via });
  };

  if (ids.isMovie) {
    if (ids.anidb) add(index.anidbToAnilist[ids.anidb], 1, 'anidb');
    for (const tmdb of ids.tmdb ?? []) for (const al of index.tmdbMovie[tmdb] ?? []) add(al, 1, 'tmdb-movie');
    for (const imdb of ids.imdb ?? []) for (const al of index.imdb[imdb] ?? []) add(al, 1, 'imdb');
    return out;
  }

  const { season, episode, absolute } = ids;

  if (ids.anidb) {
    // HAMA-style ids already point at the AniDB entry.
    add(index.anidbToAnilist[ids.anidb], episode, 'anidb');
  }

  const providers = ids.preferTmdb ? ['tmdb', 'tvdb'] : ['tvdb', 'tmdb'];
  for (const provider of providers) {
    for (const showId of ids[provider] ?? []) {
      const hit = mapProviderEpisode(index, provider, showId, season, episode, absolute);
      if (hit) add(index.anidbToAnilist[hit.anidb], hit.episode, `${provider}-${hit.via}`);
    }
  }

  // Fribb season-level mappings: no episode offsets, so the episode number is
  // used as-is and later corrected by the AniList sequel walk if it overflows.
  for (const provider of providers) {
    const table = provider === 'tvdb' ? index.fribbTvdb : index.fribbTmdbTv;
    for (const showId of ids[provider] ?? []) {
      for (const [s, al] of table[showId] ?? []) if (s === season) add(al, episode, `${provider}-fribb`);
    }
  }
  return out;
}
