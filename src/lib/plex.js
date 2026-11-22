// Plex helpers: plex.tv PIN sign-in, server discovery, metadata and
// session queries, and GUID parsing.

export const PLEX_PRODUCT = 'Anime Scrobbler';
// From the manifest when running as an extension; this module is also
// loaded by the Node tests, where there is none.
const VERSION = (globalThis.browser ?? globalThis.chrome)?.runtime?.getManifest?.().version ?? '0.0.0';

export function plexHeaders(clientId, token) {
  const h = {
    Accept: 'application/json',
    'X-Plex-Product': PLEX_PRODUCT,
    'X-Plex-Version': VERSION,
    'X-Plex-Client-Identifier': clientId,
    'X-Plex-Platform': 'Web',
    'X-Plex-Device-Name': PLEX_PRODUCT,
  };
  if (token) h['X-Plex-Token'] = token;
  return h;
}

async function getJson(url, init = {}, timeoutMs = 10000) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`Plex HTTP ${res.status} for ${new URL(url).pathname}`);
  return res.json();
}

// ---- plex.tv account -------------------------------------------------------

export async function createPin(clientId) {
  return getJson('https://plex.tv/api/v2/pins?strong=true', {
    method: 'POST',
    headers: plexHeaders(clientId),
  });
}

export function pinAuthUrl(clientId, code) {
  const params = new URLSearchParams({
    clientID: clientId,
    code,
    'context[device][product]': PLEX_PRODUCT,
  });
  return `https://app.plex.tv/auth#?${params}`;
}

export async function checkPin(clientId, pinId) {
  const pin = await getJson(`https://plex.tv/api/v2/pins/${pinId}`, { headers: plexHeaders(clientId) });
  return pin.authToken || null;
}

export async function plexUser(clientId, token) {
  return getJson('https://plex.tv/api/v2/user', { headers: plexHeaders(clientId, token) });
}

export async function plexServers(clientId, token) {
  const resources = await getJson('https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1', {
    headers: plexHeaders(clientId, token),
  });
  return resources
    .filter((r) => (r.provides ?? '').split(',').includes('server'))
    .map((r) => ({
      id: r.clientIdentifier,
      name: r.name,
      owned: Boolean(r.owned),
      token: r.accessToken,
      // Prefer direct LAN, then direct remote, then relay.
      connections: [...(r.connections ?? [])]
        .sort((a, b) => rank(a) - rank(b))
        .map((c) => c.uri),
    }));
}

const rank = (c) => (c.relay ? 2 : c.local ? 0 : 1);

/** Return the first connection URI that answers, or null. */
export async function pickConnection(connections, token, clientId) {
  for (const uri of connections) {
    try {
      await getJson(`${uri}/identity`, { headers: plexHeaders(clientId, token) }, 4000);
      return uri;
    } catch {
      // try the next one
    }
  }
  return null;
}

// ---- server API ------------------------------------------------------------

/** The server's machine identifier; the same whichever address reaches it. */
export async function serverIdentity(baseUrl, token, clientId) {
  const data = await getJson(`${baseUrl}/identity`, { headers: plexHeaders(clientId, token) }, 4000);
  return data.MediaContainer?.machineIdentifier ?? null;
}

export async function serverMetadata(baseUrl, token, ratingKey, clientId) {
  const data = await getJson(`${baseUrl}/library/metadata/${ratingKey}`, {
    headers: plexHeaders(clientId, token),
  });
  return data.MediaContainer?.Metadata?.[0] ?? null;
}

export async function serverShowEpisodes(baseUrl, token, showRatingKey, clientId) {
  const data = await getJson(`${baseUrl}/library/metadata/${showRatingKey}/allLeaves`, {
    headers: plexHeaders(clientId, token),
  });
  return data.MediaContainer?.Metadata ?? [];
}

export async function serverSessions(baseUrl, token, clientId) {
  const data = await getJson(`${baseUrl}/status/sessions`, { headers: plexHeaders(clientId, token) });
  return data.MediaContainer?.Metadata ?? [];
}

// ---- GUID parsing ----------------------------------------------------------

const num = (s) => (s != null && /^\d+$/.test(s) ? Number(s) : null);

/**
 * Collect provider ids from Plex metadata (new agents' `Guid` array and the
 * legacy `guid` string: TheTVDB, TheMovieDB, IMDb, HAMA, MyAnimeList agents).
 */
export function parsePlexGuids(metadata) {
  const ids = { tvdb: [], tmdb: [], imdb: [], anidb: null, mal: null, anilist: null };
  const addTo = (key, v) => {
    if (v != null && v !== '' && !ids[key].includes(v)) ids[key].push(v);
  };
  const guids = [metadata?.guid, ...(metadata?.Guid ?? []).map((g) => g.id)].filter(Boolean);

  for (const guid of guids) {
    let m;
    if ((m = /^tvdb:\/\/(\d+)/.exec(guid))) addTo('tvdb', Number(m[1]));
    else if ((m = /^tmdb:\/\/(\d+)/.exec(guid))) addTo('tmdb', Number(m[1]));
    else if ((m = /^imdb:\/\/(tt\d+)/.exec(guid))) addTo('imdb', m[1]);
    else if ((m = /agents\.thetvdb:\/\/(\d+)/.exec(guid))) addTo('tvdb', Number(m[1]));
    else if ((m = /agents\.themoviedb:\/\/(\d+)/.exec(guid))) addTo('tmdb', Number(m[1]));
    else if ((m = /agents\.imdb:\/\/(tt\d+)/.exec(guid))) addTo('imdb', m[1]);
    else if ((m = /agents\.hama:\/\/([a-z]+)\d*-(\w+)/.exec(guid))) {
      const [, src, id] = m;
      if (src === 'anidb') ids.anidb = num(id);
      else if (src === 'tvdb') addTo('tvdb', num(id));
      else if (src === 'tmdb') addTo('tmdb', num(id));
      else if (src === 'imdb') addTo('imdb', id);
    } else if ((m = /myanimelist:\/\/(\d+)/.exec(guid))) ids.mal = Number(m[1]);
    else if ((m = /anilist:\/\/(\d+)/.exec(guid))) ids.anilist = Number(m[1]);
  }
  ids.tvdb = ids.tvdb.filter((v) => v != null);
  ids.tmdb = ids.tmdb.filter((v) => v != null);
  return ids;
}

/**
 * Build the descriptor the matcher works from.
 * @param {object} item  episode or movie metadata
 * @param {object|null} show  show metadata (for episodes)
 */
export function describePlexItem(item, show) {
  const isMovie = item.type === 'movie';
  const ids = parsePlexGuids(isMovie ? item : show ?? {});
  // HAMA puts the AniDB id on the episode guid too.
  if (!isMovie && !ids.anidb) {
    const epIds = parsePlexGuids({ guid: item.guid });
    if (epIds.anidb) ids.anidb = epIds.anidb;
  }
  const ordering = show?.showOrdering ?? null;
  const genres = ((isMovie ? item : show)?.Genre ?? []).map((g) => String(g.tag ?? '').toLowerCase()).filter(Boolean);
  return {
    type: isMovie ? 'movie' : 'episode',
    ratingKey: String(item.ratingKey),
    showKey: isMovie ? null : String(item.grandparentRatingKey ?? show?.ratingKey ?? ''),
    showGuid: isMovie ? item.guid : item.grandparentGuid ?? show?.guid ?? null,
    title: isMovie ? item.title : item.grandparentTitle ?? show?.title,
    originalTitle: (isMovie ? item.originalTitle : show?.originalTitle) ?? null,
    episodeTitle: isMovie ? null : item.title,
    year: (isMovie ? item.year : show?.year ?? item.year) ?? null,
    season: isMovie ? null : num(String(item.parentIndex ?? '')) ?? 1,
    episode: isMovie ? 1 : num(String(item.index ?? '')),
    absolute: num(String(item.absoluteIndex ?? '')),
    library: item.librarySectionTitle ?? null,
    thumb: isMovie ? item.thumb : item.grandparentThumb ?? item.parentThumb ?? null,
    ordering,
    genres,
    ids,
  };
}
