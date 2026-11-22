// AniList access for the background: token handling, OAuth, media cache.

import { ANILIST_PIN_REDIRECT, AniListClient, AniListError, authorizeUrl, tokenFromRedirect } from './anilist.js';
import { ext } from './browser.js';
import { ANILIST_CLIENT_ID } from './config.js';
import { getLocal, removeLocal, setLocal } from './storage.js';

const MEDIA_TTL_MS = 60 * 60 * 1000;
const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;
const mediaCache = new Map();

export async function getAuth() {
  const auth = await getLocal('anilistAuth');
  if (auth?.expiresAt && auth.expiresAt < Date.now()) return null;
  return auth;
}

export async function client() {
  const auth = await getAuth();
  return new AniListClient({ token: auth?.token ?? null });
}

const SIGNED_OUT_MESSAGE = 'AniList sign-in expired. Reconnect in the settings.';

/**
 * Retry once when AniList rate limits us. A 401 means the token was revoked
 * or expired: drop it so the UI asks the user to reconnect.
 */
export async function withRetry(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err.status === 401) {
      await logout();
      throw new AniListError(SIGNED_OUT_MESSAGE, { status: 401 });
    }
    if (err.status !== 429) throw err;
    await new Promise((r) => setTimeout(r, Math.min(60, err.retryAfter ?? 30) * 1000));
    return fn();
  }
}

export async function getMedia(id) {
  const cached = mediaCache.get(id);
  if (cached && cached.expires > Date.now()) return cached.media;
  const c = await client();
  const media = await withRetry(() => c.media(id));
  mediaCache.set(id, { media, expires: Date.now() + MEDIA_TTL_MS });
  return media;
}

export function forgetMedia(id) {
  mediaCache.delete(id);
}

export async function search(q) {
  const c = await client();
  return withRetry(() => c.search(q));
}

const VIEWER_TTL_MS = 6 * 60 * 60 * 1000;

const viewerSummary = (viewer) => ({
  id: viewer.id,
  name: viewer.name,
  avatar: viewer.avatar?.medium,
  url: viewer.siteUrl,
  scoreFormat: viewer.mediaListOptions?.scoreFormat ?? 'POINT_10_DECIMAL',
  fetchedAt: Date.now(),
});

async function storeToken(token, expiresAt) {
  const viewer = await new AniListClient({ token }).viewer();
  const auth = { token, expiresAt, user: viewerSummary(viewer) };
  await setLocal('anilistAuth', auth);
  return auth.user;
}

/** The viewer's score format, refreshed periodically in case it changed on AniList. */
export async function scoreFormat() {
  const auth = await getAuth();
  if (!auth) return null;
  if (!auth.user.scoreFormat || Date.now() - (auth.user.fetchedAt ?? 0) > VIEWER_TTL_MS) {
    try {
      auth.user = viewerSummary(await new AniListClient({ token: auth.token }).viewer());
      await setLocal('anilistAuth', auth);
    } catch (err) {
      console.warn('[scrobbler] viewer refresh failed', err);
    }
  }
  return auth.user.scoreFormat ?? 'POINT_10_DECIMAL';
}

export async function effectiveClientId() {
  return (await getLocal('anilistClientId', '')) || ANILIST_CLIENT_ID;
}

/**
 * Start sign-in: open AniList's approval page in a tab. AniList redirects
 * to its PIN page with the token in the URL fragment, which
 * handleAuthRedirect() picks up. Works for every browser and extension id,
 * because the redirect URL is AniList's own page.
 */
export async function login() {
  const id = await effectiveClientId();
  if (!id) throw new Error('No AniList client ID configured');
  // No redirect_uri: AniList uses the one registered on the client (as in
  // its implicit-grant docs); sending it can trip unsupported_grant_type.
  const tab = await ext.tabs.create({ url: authorizeUrl(id) });
  await ext.storage.session.set({ anilistPending: { tabId: tab.id, startedAt: Date.now() } });
  return { pending: true };
}

export async function pendingLogin() {
  const { anilistPending } = await ext.storage.session.get('anilistPending');
  return anilistPending && Date.now() - anilistPending.startedAt < LOGIN_TIMEOUT_MS ? anilistPending : null;
}

export async function cancelLogin() {
  await ext.storage.session.remove('anilistPending');
}

/** tabs.onUpdated hook. Returns true when a login completed. */
export async function handleAuthRedirect(tabId, url) {
  if (!url?.startsWith(ANILIST_PIN_REDIRECT) || !url.includes('access_token=')) return false;
  const pending = await pendingLogin();
  // Only the tab we opened may complete sign-in; otherwise any page could
  // navigate to the PIN URL with its own token while a login is pending.
  if (!pending || pending.tabId !== tabId) return false;
  const { token, expiresAt } = tokenFromRedirect(url);
  await storeToken(token, expiresAt);
  await cancelLogin();
  ext.tabs.remove(tabId).catch(() => {});
  return true;
}

/** For the PIN flow: the user pastes the token AniList displays. */
export async function loginWithToken(token) {
  const trimmed = String(token ?? '').trim();
  if (!trimmed) throw new Error('Paste the token AniList displayed');
  // AniList tokens last one year.
  return storeToken(trimmed, Date.now() + 365 * 24 * 60 * 60 * 1000);
}

export async function logout() {
  await removeLocal('anilistAuth');
  mediaCache.clear(); // cached media carries the previous account's list entry
}
