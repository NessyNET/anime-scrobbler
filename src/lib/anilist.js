// Minimal AniList GraphQL client.

export const ANILIST_API = 'https://graphql.anilist.co';
export const ANILIST_AUTHORIZE = 'https://anilist.co/api/v2/oauth/authorize';
// AniList shows the token on this page for copy/paste when used as redirect URI.
export const ANILIST_PIN_REDIRECT = 'https://anilist.co/api/v2/oauth/pin';

const MEDIA_FIELDS = `
  id
  idMal
  type
  format
  status
  episodes
  season
  seasonYear
  startDate { year month day }
  title { romaji english native userPreferred }
  synonyms
  coverImage { medium large }
  siteUrl
  relations {
    edges {
      relationType(version: 2)
      node { id type format episodes startDate { year month day } title { userPreferred } }
    }
  }
`;

const LIST_ENTRY_FIELDS = `
  id
  status
  progress
  repeat
  score
  startedAt { year month day }
  completedAt { year month day }
`;

export class AniListError extends Error {
  constructor(message, { status, retryAfter } = {}) {
    super(message);
    this.name = 'AniListError';
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export class AniListClient {
  constructor({ token = null, fetchImpl = globalThis.fetch.bind(globalThis) } = {}) {
    this.token = token;
    this.fetch = fetchImpl;
  }

  async query(query, variables = {}) {
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const res = await this.fetch(ANILIST_API, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, variables }),
    });
    let body = null;
    try {
      body = await res.json();
    } catch {
      // fall through to the status check
    }
    if (!res.ok || body?.errors?.length) {
      const message = body?.errors?.map((e) => e.message).join('; ') || `AniList HTTP ${res.status}`;
      const retryAfter = Number(res.headers?.get?.('Retry-After')) || undefined;
      throw new AniListError(message, { status: res.status, retryAfter });
    }
    return body.data;
  }

  async viewer() {
    const data = await this.query(`query { Viewer { id name avatar { medium } siteUrl mediaListOptions { scoreFormat } } }`);
    return data.Viewer;
  }

  /** Media plus the viewer's list entry (when authenticated). */
  async media(id) {
    const entry = this.token ? `mediaListEntry { ${LIST_ENTRY_FIELDS} }` : '';
    const data = await this.query(`query ($id: Int) { Media(id: $id, type: ANIME) { ${MEDIA_FIELDS} ${entry} } }`, {
      id,
    });
    return data.Media;
  }

  async mediaByMal(idMal) {
    const data = await this.query(`query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { ${MEDIA_FIELDS} } }`, {
      idMal,
    });
    return data.Media;
  }

  async search(search, { perPage = 10 } = {}) {
    const data = await this.query(
      `query ($search: String, $perPage: Int) {
        Page(perPage: $perPage) { media(search: $search, type: ANIME, sort: SEARCH_MATCH) { ${MEDIA_FIELDS} } }
      }`,
      { search, perPage },
    );
    return data.Page.media;
  }

  /** Fresh episode count and list entry in one request. */
  async entryState(mediaId) {
    const data = await this.query(
      `query ($id: Int) { Media(id: $id, type: ANIME) { id episodes mediaListEntry { ${LIST_ENTRY_FIELDS} } } }`,
      { id: mediaId },
    );
    return { episodes: data.Media.episodes ?? null, entry: data.Media.mediaListEntry ?? null };
  }

  async listEntry(mediaId) {
    return (await this.entryState(mediaId)).entry;
  }

  async saveEntry({ mediaId, status, progress, repeat, score, startedAt, completedAt }) {
    const vars = { mediaId, status, progress, repeat, score, startedAt, completedAt };
    for (const k of Object.keys(vars)) if (vars[k] === undefined) delete vars[k];
    const data = await this.query(
      `mutation ($mediaId: Int, $status: MediaListStatus, $progress: Int, $repeat: Int, $score: Float,
                 $startedAt: FuzzyDateInput, $completedAt: FuzzyDateInput) {
        SaveMediaListEntry(mediaId: $mediaId, status: $status, progress: $progress, repeat: $repeat, score: $score,
                           startedAt: $startedAt, completedAt: $completedAt) { ${LIST_ENTRY_FIELDS} }
      }`,
      vars,
    );
    return data.SaveMediaListEntry;
  }
}

export function authorizeUrl(clientId, redirectUri) {
  const params = new URLSearchParams({ client_id: String(clientId), response_type: 'token' });
  if (redirectUri) params.set('redirect_uri', redirectUri);
  return `${ANILIST_AUTHORIZE}?${params}`;
}

/** Extract the access token from an implicit-grant redirect URL. */
export function tokenFromRedirect(url) {
  const hash = new URL(url).hash.replace(/^#/, '');
  const params = new URLSearchParams(hash);
  const token = params.get('access_token');
  if (!token) throw new Error(params.get('error_description') || params.get('error') || 'No token returned');
  const expiresIn = Number(params.get('expires_in')) || null;
  return { token, expiresAt: expiresIn ? Date.now() + expiresIn * 1000 : null };
}
