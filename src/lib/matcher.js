// Resolve a Plex item to an AniList media + episode number.

import { resolveIds } from './mappings.js';
import { bestTitleScore, stripYear } from './titles.js';

const SERIES_FORMATS = new Set(['TV', 'TV_SHORT', 'ONA']);
const MAX_SEQUEL_HOPS = 12;
export const TITLE_MATCH_THRESHOLD = 0.8;

const ANIME_GENRES = new Set(['anime', 'animation']);

/** Plex tags the show/movie as anime or animation. */
export function looksLikeAnime(item) {
  return (item.genres ?? []).some((g) => ANIME_GENRES.has(g));
}

export function overrideKey(item) {
  return item.type === 'movie' ? `${item.showGuid ?? item.ratingKey}` : `${item.showGuid ?? item.showKey}|${item.season}`;
}

function nextSequel(media, { seriesOnly = true } = {}) {
  const sequels = (media.relations?.edges ?? [])
    .filter((e) => e.relationType === 'SEQUEL' && e.node.type === 'ANIME')
    .map((e) => e.node)
    .filter((n) => !seriesOnly || SERIES_FORMATS.has(n.format));
  const key = (n) => (n.startDate?.year ?? 9999) * 10000 + (n.startDate?.month ?? 99) * 100 + (n.startDate?.day ?? 99);
  sequels.sort((a, b) => key(a) - key(b));
  return sequels[0] ?? null;
}

/**
 * When an episode number runs past a media's episode count (absolute
 * numbering, or a TVDB season spanning several AniList entries) move along
 * the sequel chain.
 */
export async function normalizeEpisode(getMedia, media, episode) {
  let current = media;
  let ep = episode;
  for (let hop = 0; hop < MAX_SEQUEL_HOPS; hop++) {
    if (!current.episodes || ep <= current.episodes) return { media: current, episode: ep };
    const next = nextSequel(current);
    if (!next) return { media: current, episode: ep };
    ep -= current.episodes;
    current = await getMedia(next.id);
  }
  return { media: current, episode: ep };
}

function scoreCandidate(item, media) {
  const queries = [item.title, stripYear(item.title), item.originalTitle].filter(Boolean);
  const titleScore = Math.max(...queries.map((q) => bestTitleScore(q, media)));
  let score = titleScore;
  const wantsMovie = item.type === 'movie';
  if (wantsMovie !== (media.format === 'MOVIE')) score -= 0.15;
  const year = media.startDate?.year ?? media.seasonYear;
  if (item.year && year) score += item.year === year ? 0.05 : -Math.min(0.1, Math.abs(item.year - year) * 0.02);
  return { score, exact: titleScore >= 0.95 };
}

export async function searchByTitle(deps, item) {
  const queries = [...new Set([stripYear(item.title), item.originalTitle].filter(Boolean))];
  let best = null;
  for (const q of queries) {
    const results = await deps.search(q);
    for (const media of results) {
      const { score, exact } = scoreCandidate(item, media);
      if (!best || score > best.score) best = { media, score, exact };
    }
    if (best?.score >= 1) break;
  }
  return best && best.score >= TITLE_MATCH_THRESHOLD ? best : null;
}

/**
 * @param {object} item  output of describePlexItem
 * @param {object} deps  { index, getMedia(id), search(q), overrides, absoluteEpisode?(), titleFallback }
 * @returns {Promise<null|{media, episode, via, confidence}>}
 */
export async function matchItem(item, deps) {
  const { index, getMedia, overrides = {} } = deps;
  const episode = item.episode ?? 1;

  const finish = async (mediaId, ep, via, confidence) => {
    const media = await getMedia(mediaId);
    if (!media) return null;
    const norm = item.type === 'movie' ? { media, episode: 1 } : await normalizeEpisode(getMedia, media, ep);
    return { media: norm.media, episode: norm.episode, via, confidence };
  };

  const override = overrides[overrideKey(item)];
  if (override) return finish(override.anilistId, episode - (override.offset ?? 0), 'manual', 'high');

  if (item.ids.anilist) return finish(item.ids.anilist, episode, 'anilist-guid', 'high');

  if (index) {
    if (item.ids.mal && index.malToAnilist[item.ids.mal]) {
      return finish(index.malToAnilist[item.ids.mal], episode, 'mal-guid', 'high');
    }
    const query = {
      isMovie: item.type === 'movie',
      tvdb: item.ids.tvdb,
      tmdb: item.ids.tmdb,
      imdb: item.ids.imdb,
      anidb: item.ids.anidb,
      season: item.season,
      episode,
      absolute: item.absolute ?? undefined,
      preferTmdb: /^tmdb/i.test(item.ordering ?? ''),
    };
    let candidates = resolveIds(index, query);
    if (candidates[0]?.via.endsWith('absolute') && item.absolute == null && item.season > 1 && deps.absoluteEpisode) {
      const absolute = await deps.absoluteEpisode();
      if (absolute) candidates = resolveIds(index, { ...query, absolute });
    }
    if (candidates.length) {
      const c = candidates[0];
      return finish(c.anilistId, c.episode, c.via, 'high');
    }
  }

  if (deps.titleFallback === false) return null;
  const hit = await searchByTitle(deps, item);
  if (!hit) return null;
  let media = hit.media;
  if (item.type !== 'movie' && item.season > 1) {
    // Search hit is assumed to be season 1; walk forward to the Plex season.
    for (let s = 1; s < item.season; s++) {
      const next = nextSequel(media);
      if (!next) return null;
      media = await getMedia(next.id);
    }
  }
  return finish(media.id, episode, 'title-search', hit.exact ? 'medium' : 'low');
}
