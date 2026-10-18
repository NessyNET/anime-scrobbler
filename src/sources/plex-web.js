// Detects playback in Plex Web (app.plex.tv or a server's /web) by watching
// the timeline reports the player sends to the Plex server every few seconds.

import { ext } from '../lib/browser.js';

const STATES = new Set(['playing', 'paused', 'stopped', 'buffering']);

export function parseTimelineRequest(url, headers = []) {
  const u = new URL(url);
  if (!u.pathname.endsWith('/:/timeline')) return null;
  const p = u.searchParams;
  const header = (name) => headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;
  const ratingKey = p.get('ratingKey') ?? p.get('key')?.match(/\/library\/metadata\/(\d+)/)?.[1];
  const token = p.get('X-Plex-Token') ?? header('X-Plex-Token');
  const state = p.get('state');
  if (!ratingKey || !token || !STATES.has(state)) return null;
  // Strip a path prefix (some reverse proxies mount Plex under /plex).
  const base = `${u.origin}${u.pathname.slice(0, -'/:/timeline'.length)}`;
  return {
    source: 'plex-web',
    baseUrl: base,
    token,
    ratingKey: String(ratingKey),
    state,
    time: Number(p.get('time')) || 0,
    duration: Number(p.get('duration')) || 0,
    device: p.get('X-Plex-Device-Name') ?? header('X-Plex-Device-Name') ?? 'Plex Web',
  };
}

export function startPlexWebSource(onPlayback) {
  ext.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      if (details.method !== 'GET' && details.method !== 'POST') return;
      try {
        const event = parseTimelineRequest(details.url, details.requestHeaders);
        if (event) onPlayback(event);
      } catch (err) {
        console.warn('[scrobbler] timeline parse failed', err);
      }
    },
    { urls: ['*://*/*:/timeline*'] },
    ['requestHeaders'],
  );
}
