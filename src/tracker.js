// Playback tracker: receives playback events from detection sources,
// resolves them to AniList and scrobbles once the watch threshold is hit.

import { client, forgetMedia, getMedia, scoreFormat, search, withRetry } from './lib/anilist-service.js';
import { ext } from './lib/browser.js';
import { getMappingIndex } from './lib/mapping-store.js';
import { looksLikeAnime, matchItem, overrideKey } from './lib/matcher.js';
import { describePlexItem, serverIdentity, serverMetadata, serverShowEpisodes } from './lib/plex.js';
import { normalizeScore } from './lib/score.js';
import { decideUpdate } from './lib/scrobble.js';
import { addHistory, clientId, getLocal, getSettings, setLocal } from './lib/storage.js';

const SESSION_TTL_MS = 6 * 60 * 60 * 1000;
const RECENT_SCROBBLE_MS = 6 * 60 * 60 * 1000;
const RETRY_BASE_MS = 30 * 1000;
const RETRY_MAX_MS = 10 * 60 * 1000;

// key -> session record (mirrored to storage.session so a restarted
// service worker keeps its state).
let sessions = null;
const queues = new Map();
const metadataCache = new Map();
const serverIds = new Map(); // baseUrl -> Promise<machine id | null>

/**
 * One server is reachable at several addresses (LAN, remote, relay), and
 * Plex Web and the session poll may each use a different one. Sessions are
 * keyed by the server's machine id so one playback is one session.
 */
function serverKey(event) {
  if (event.serverId) return Promise.resolve(event.serverId);
  let pending = serverIds.get(event.baseUrl);
  if (!pending) {
    pending = clientId()
      .then((cid) => serverIdentity(event.baseUrl, event.token, cid))
      .catch(() => null);
    serverIds.set(event.baseUrl, pending);
    // Do not remember a failed lookup; fall back to the address for now.
    pending.then((id) => id ?? serverIds.delete(event.baseUrl));
  }
  return pending.then((id) => id ?? event.baseUrl);
}

async function loadSessions() {
  if (!sessions) {
    const stored = (await ext.storage.session?.get('sessions'))?.sessions;
    sessions = new Map(Object.entries(stored ?? {}));
  }
  return sessions;
}

async function persist() {
  const now = Date.now();
  for (const [k, s] of sessions) if (now - s.updatedAt > SESSION_TTL_MS) sessions.delete(k);
  await ext.storage.session?.set({ sessions: Object.fromEntries(sessions) });
  await updateBadge();
  ext.runtime.sendMessage({ type: 'stateChanged' }).catch(() => {});
}

/** Serialise work per playback key. */
function enqueue(key, fn) {
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn).catch((err) => console.error('[scrobbler]', err));
  queues.set(key, next);
  next.finally(() => {
    if (queues.get(key) === next) queues.delete(key);
  });
  return next;
}

export async function latestSession() {
  const all = [...(await loadSessions()).values()];
  all.sort((a, b) => b.updatedAt - a.updatedAt);
  return all[0] ?? null;
}

export async function allSessions() {
  return [...(await loadSessions()).values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

async function updateBadge() {
  const s = await latestSession();
  const badge = {
    scrobbled: ['✓', '#2e9d5b'],
    confirm: ['?', '#d98b1c'],
    unmatched: ['?', '#d98b1c'],
    error: ['!', '#c93c3c'],
  }[s?.status] ?? ['', '#3b82f6'];
  await ext.action.setBadgeText({ text: badge[0] });
  await ext.action.setBadgeBackgroundColor({ color: badge[1] });
  await ext.action.setTitle({ title: s ? `Anime Scrobbler — ${s.item?.title ?? ''}: ${s.message ?? s.status}` : 'Anime Scrobbler' });
}

/**
 * Record a failure. Playback events arrive every few seconds, so retries
 * back off (30 s, 1 min, 2 min ... capped at 10 min) instead of hitting
 * Plex/AniList on each one.
 */
function fail(session, message) {
  session.status = 'error';
  session.message = message;
  session.failures = (session.failures ?? 0) + 1;
  session.retryAt = Date.now() + Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (session.failures - 1));
}

function clearFailure(session) {
  delete session.failures;
  delete session.retryAt;
}

async function cachedMetadata(baseUrl, token, ratingKey) {
  const key = `${baseUrl}|${ratingKey}`;
  const hit = metadataCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.data;
  const data = await serverMetadata(baseUrl, token, ratingKey, await clientId());
  metadataCache.set(key, { data, expires: Date.now() + 30 * 60 * 1000 });
  return data;
}

function libraryList(settings) {
  return settings.libraries
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function libraryAllowed(settings, item) {
  const allowed = libraryList(settings);
  return !allowed.length || !item.library || allowed.includes(item.library.toLowerCase());
}

/**
 * Title search sends the title to AniList and can match live-action
 * namesakes, so it only runs for items Plex tags as anime/animation or
 * whose library the user listed explicitly.
 */
function titleSearchAllowed(settings, item) {
  if (!settings.titleFallback) return false;
  if (looksLikeAnime(item)) return true;
  return Boolean(item.library) && libraryList(settings).includes(item.library.toLowerCase());
}

function summarizeMatch(match) {
  const m = match.media;
  return {
    mediaId: m.id,
    title: m.title.userPreferred ?? m.title.romaji,
    cover: m.coverImage?.medium,
    siteUrl: m.siteUrl,
    episodes: m.episodes,
    format: m.format,
    year: m.startDate?.year ?? m.seasonYear,
    episode: match.episode,
    via: match.via,
    confidence: match.confidence,
    entry: m.mediaListEntry ?? null,
  };
}

async function resolve(session, event) {
  const settings = await getSettings();
  const meta = await cachedMetadata(event.baseUrl, event.token, event.ratingKey);
  if (!meta) throw new Error('Plex returned no metadata');
  if (meta.type !== 'episode' && meta.type !== 'movie') {
    session.status = 'ignored';
    session.message = `Not a video (${meta.type})`;
    return;
  }
  const show = meta.type === 'episode' && meta.grandparentRatingKey
    ? await cachedMetadata(event.baseUrl, event.token, meta.grandparentRatingKey)
    : null;
  const item = describePlexItem(meta, show);
  session.item = item;

  if (!libraryAllowed(settings, item)) {
    session.status = 'ignored';
    session.message = `Library "${item.library}" is not in your scrobble list`;
    return;
  }

  const titleFallback = titleSearchAllowed(settings, item);
  const match = await matchItem(item, {
    index: await getMappingIndex(),
    getMedia,
    search,
    overrides: await getLocal('overrides', {}),
    titleFallback,
    absoluteEpisode: async () => {
      const leaves = await serverShowEpisodes(event.baseUrl, event.token, item.showKey, await clientId());
      const ordered = leaves
        .filter((e) => Number(e.parentIndex) > 0)
        .sort((a, b) => a.parentIndex - b.parentIndex || a.index - b.index);
      const pos = ordered.findIndex((e) => String(e.ratingKey) === item.ratingKey);
      return pos >= 0 ? pos + 1 : null;
    },
  });

  if (!match && settings.titleFallback && !titleFallback) {
    session.match = null;
    session.status = 'ignored';
    session.message = 'Not recognised as anime. Choose a match to sync it.';
    return;
  }
  if (!match) {
    session.match = null;
    session.status = 'unmatched';
    session.message = 'No AniList match — pick one in the popup';
    return;
  }
  session.match = summarizeMatch(match);
  session.status = 'watching';
  session.message = `Matched via ${match.via}`;
}

/**
 * Handle one playback event.
 * event: { source, baseUrl, token, ratingKey, state, time, duration, device?, serverId? }
 */
export async function handlePlayback(event) {
  const key = `${await serverKey(event)}|${event.ratingKey}`;
  return enqueue(key, async () => {
    const all = await loadSessions();
    let session = all.get(key);
    if (!session) {
      session = { key, source: event.source, baseUrl: event.baseUrl, ratingKey: event.ratingKey, status: 'resolving', startedAt: Date.now() };
      all.set(key, session);
    }
    session.state = event.state;
    session.time = event.time ?? session.time;
    session.duration = event.duration || session.duration;
    session.device = event.device ?? session.device;
    session.updatedAt = Date.now();
    // Keep the address and token of whichever source reported last.
    session.source = event.source;
    session.baseUrl = event.baseUrl;
    session.token = event.token;

    const backingOff = session.status === 'error' && session.retryAt > Date.now();
    if (!backingOff) {
      if (session.status === 'resolving' || (session.status === 'error' && !session.match)) {
        try {
          await resolve(session, event);
          clearFailure(session);
        } catch (err) {
          fail(session, err.message);
        }
      }
      await maybeScrobble(session);
    }
    await persist();
  });
}

async function maybeScrobble(session, { force = false } = {}) {
  if (!session.match || ['scrobbled', 'skipped', 'ignored'].includes(session.status)) return;
  const settings = await getSettings();
  if (!settings.enabled && !force) return;
  const pct = session.duration ? (100 * (session.time ?? 0)) / session.duration : 0;
  session.percent = Math.round(pct);
  if (!force && pct < settings.threshold) return;
  if (!force && session.match.confidence === 'low' && !settings.autoLowConfidence) {
    session.status = 'confirm';
    session.message = 'Low-confidence match — confirm in the popup';
    return;
  }
  await scrobble(session, settings);
}

async function scrobble(session, settings) {
  const { mediaId, episode } = session.match;
  const recentKey = `${mediaId}:${episode}`;
  const recent = await getLocal('recentScrobbles', {});
  if (recent[recentKey] && Date.now() - recent[recentKey] < RECENT_SCROBBLE_MS) {
    session.status = 'scrobbled';
    session.message = `Episode ${episode} already synced`;
    clearFailure(session);
    return;
  }

  const c = await client();
  if (!c.token) {
    session.status = 'error';
    session.message = 'Connect AniList in the settings';
    return;
  }
  try {
    const media = await getMedia(mediaId);
    const entry = await withRetry(() => c.listEntry(mediaId));
    const decision = decideUpdate({ entry, media, episode, settings });
    clearFailure(session);
    if (decision.action === 'skip') {
      session.status = 'skipped';
      session.message = decision.reason;
      session.match.entry = entry;
      return;
    }
    const saved = await withRetry(() => c.saveEntry({ mediaId, ...decision.changes }));
    forgetMedia(mediaId);
    session.match.entry = saved;
    session.status = 'scrobbled';
    session.message = `${decision.summary} on AniList`;

    for (const [k, at] of Object.entries(recent)) if (Date.now() - at > RECENT_SCROBBLE_MS) delete recent[k];
    recent[recentKey] = Date.now();
    await setLocal('recentScrobbles', recent);
    await addHistory({
      mediaId,
      title: session.match.title,
      cover: session.match.cover,
      siteUrl: session.match.siteUrl,
      episode,
      episodes: session.match.episodes,
      summary: decision.summary,
      status: saved.status,
      source: session.item?.title,
    });
    if (settings.notifications) {
      ext.notifications
        .create(`scrobble-${mediaId}-${episode}`, {
          type: 'basic',
          iconUrl: ext.runtime.getURL('src/icons/icon-128.png'),
          title: session.match.title,
          message: `Episode ${episode}${session.match.episodes ? `/${session.match.episodes}` : ''} — ${decision.summary}`,
        })
        .catch(() => {});
    }
  } catch (err) {
    fail(session, `AniList: ${err.message}`);
  }
}

// ---- popup actions ---------------------------------------------------------

export function scrobbleNow(key) {
  return enqueue(key, async () => {
    const session = (await loadSessions()).get(key);
    if (!session?.match) throw new Error('Nothing matched to scrobble');
    if (session.status === 'scrobbled') return;
    session.status = 'watching';
    clearFailure(session);
    await scrobble(session, await getSettings());
    await persist();
  });
}

/** Set the viewer's score for the matched entry (0 clears it). */
export function setScore(key, value) {
  return enqueue(key, async () => {
    const session = (await loadSessions()).get(key);
    if (!session?.match) throw new Error('Nothing matched to rate');
    const c = await client();
    if (!c.token) throw new Error('Connect AniList in the settings');
    const format = await scoreFormat();
    const score = normalizeScore(format, value);
    if (score == null) throw new Error('Score out of range');
    const { mediaId } = session.match;
    const entry = await withRetry(() => c.listEntry(mediaId));
    // Rating something not on the list adds it as Watching.
    const saved = await withRetry(() => c.saveEntry({ mediaId, score, status: entry ? undefined : 'CURRENT' }));
    forgetMedia(mediaId);
    session.match.entry = saved;
    await persist();
  });
}

/** Pin a Plex show/season (or movie) to an AniList entry. */
export function setOverride(key, anilistId, offset = 0) {
  return enqueue(key, async () => {
    const session = (await loadSessions()).get(key);
    if (!session?.item) throw new Error('Unknown playback');
    const overrides = await getLocal('overrides', {});
    const media = await getMedia(anilistId);
    overrides[overrideKey(session.item)] = {
      anilistId,
      offset: Number(offset) || 0,
      title: media.title.userPreferred,
      plexTitle: session.item.title,
      season: session.item.season,
    };
    await setLocal('overrides', overrides);
    await rematch(session);
  });
}

async function rematch(session) {
  const event = { baseUrl: session.baseUrl, token: session.token, ratingKey: session.ratingKey };
  session.status = 'resolving';
  clearFailure(session);
  try {
    await resolve(session, event);
    await maybeScrobble(session);
  } catch (err) {
    fail(session, err.message);
  }
  await persist();
}

export async function removeOverride(overrideId) {
  const overrides = await getLocal('overrides', {});
  delete overrides[overrideId];
  await setLocal('overrides', overrides);
}

export async function dismiss(key) {
  (await loadSessions()).delete(key);
  await persist();
}
