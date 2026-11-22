// Detects playback on any device by polling the "Now Playing" sessions of
// Plex servers the signed-in account owns.

import { clientId, getLocal, setLocal } from '../lib/storage.js';
import { pickConnection, serverSessions } from '../lib/plex.js';

// server id -> { ratingKey -> last event } for stop detection.
const lastSeen = new Map();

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

    const seen = lastSeen.get(server.id) ?? new Map();
    const now = new Map();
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
      now.set(event.ratingKey, event);
      onPlayback(event);
    }
    for (const [ratingKey, event] of seen) {
      if (!now.has(ratingKey)) onPlayback({ ...event, state: 'stopped' });
    }
    lastSeen.set(server.id, now);
  }
  if (changed) await setLocal('plexAuth', plex);
}
