// Persistent settings and state in extension storage.

import { ext } from './browser.js';

export const DEFAULT_SETTINGS = {
  enabled: true,
  threshold: 80, // percent watched before an episode counts
  rewatch: true, // completed + episode 1 starts a rewatch
  resumeDropped: true, // watching a dropped/paused show moves it back to Watching
  titleFallback: true, // search AniList by title when id mapping fails
  autoLowConfidence: false, // scrobble low-confidence title matches without asking
  notifications: true,
  libraries: '', // comma separated Plex library names; empty = all
  pollSessions: true, // poll owned servers for playback on other devices
};

export async function getSettings() {
  const { settings } = await ext.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
}

export async function saveSettings(patch) {
  const settings = { ...(await getSettings()), ...patch };
  await ext.storage.local.set({ settings });
  return settings;
}

export async function getLocal(key, fallback = null) {
  const data = await ext.storage.local.get(key);
  return data[key] ?? fallback;
}

export async function setLocal(key, value) {
  await ext.storage.local.set({ [key]: value });
}

export async function removeLocal(key) {
  await ext.storage.local.remove(key);
}

const HISTORY_LIMIT = 100;

export async function addHistory(record) {
  const history = await getLocal('history', []);
  history.unshift({ at: Date.now(), ...record });
  await setLocal('history', history.slice(0, HISTORY_LIMIT));
}

export async function clientId() {
  let id = await getLocal('plexClientId');
  if (!id) {
    id = crypto.randomUUID();
    await setLocal('plexClientId', id);
  }
  return id;
}
