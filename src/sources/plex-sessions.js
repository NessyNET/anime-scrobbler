// Detects playback on any device by polling the "Now Playing" sessions of
// Plex servers the signed-in account owns.

import { ext } from '../lib/browser.js';
import { clientId, getLocal, setLocal } from '../lib/storage.js';
import { pickConnection, serverSessions } from '../lib/plex.js';

// Last poll's sessions, { server id: { ratingKey: event } }, for stop
// detection. Kept in session storage because the background page is usually
// unloaded between polls.
const LAST_SEEN = 'plexLastSeen';

function isMine(session, server, account) {
  const user = session.User ?? {};
  if (account?.id && String(user.id) === String(account.id)) return true;
  if (server.owned && String(user.id) === '1') return true;
  const names = [account?.username, account?.title].filter(Boolean).map((n) => n.toLowerCase());
  return Boolean(user.title) && names.includes(user.title.toLowerCase());
}

const STATE_MAP = { playing: 'playing', paused: 'paused', buffering: 'buffering' };

export async function pollSessions(onPlayback) {
  const plex = await getLocal('plexAuth');
  if (!plex?.token) return;
  const cid = await clientId();
  const servers = (plex.servers ?? []).filter((s) => s.owned && s.enabled !== false);
  let changed = false;
  const lastSeen = (await ext.storage.session.get(LAST_SEEN))[LAST_SEEN] ?? {};

  for (const server of servers) {
    let uri = server.activeUri;
    let sessions;
    try {
      if (!uri) throw new Error('no connection yet');
      sessions = await serverSessions(uri, server.token, cid);
    } catch {
      uri = await pickConnection(server.connections, server.token, cid);
      if (!uri) continue;
      server.activeUri = uri;
      changed = true;
      try {
        sessions = await serverSessions(uri, server.token, cid);
      } catch (err) {
        console.warn(`[scrobbler] sessions failed for ${server.name}`, err);
        continue;
      }
    }

    const seen = lastSeen[server.id] ?? {};
    const now = {};
    for (const s of sessions) {
      if (!['episode', 'movie'].includes(s.type) || !isMine(s, server, plex.user)) continue;
      const event = {
        source: 'plex-session',
        serverId: server.id,
        baseUrl: uri,
        token: server.token,
        ratingKey: String(s.ratingKey),
        state: STATE_MAP[s.Player?.state] ?? 'playing',
        time: Number(s.viewOffset) || 0,
        duration: Number(s.duration) || 0,
        device: s.Player?.title ?? s.Player?.product,
      };
      now[event.ratingKey] = event;
      onPlayback(event);
    }
    for (const [ratingKey, event] of Object.entries(seen)) {
      if (!(ratingKey in now)) onPlayback({ ...event, state: 'stopped' });
    }
    lastSeen[server.id] = now;
  }
  await ext.storage.session.set({ [LAST_SEEN]: lastSeen });
  if (changed) await setLocal('plexAuth', plex);
}
