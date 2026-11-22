// Plex account sign-in (PIN flow) for the background.

import { ext } from './browser.js';
import { checkPin, createPin, pinAuthUrl, plexServers, plexUser } from './plex.js';
import { clientId, getLocal, removeLocal, setLocal } from './storage.js';

const PIN_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * Start sign-in: create a PIN and open Plex's approval page. The pending PIN
 * lives in session storage and the settings page polls checkLogin(), so
 * nothing depends on the background page staying alive.
 */
export async function login() {
  const cid = await clientId();
  const pin = await createPin(cid);
  const tab = await ext.tabs.create({ url: pinAuthUrl(cid, pin.code) });
  await ext.storage.session.set({ plexPending: { pinId: pin.id, tabId: tab.id, startedAt: Date.now() } });
  return { pending: true };
}

export async function pendingLogin() {
  const { plexPending } = await ext.storage.session.get('plexPending');
  return plexPending && Date.now() - plexPending.startedAt < PIN_TIMEOUT_MS ? plexPending : null;
}

export async function cancelLogin() {
  await ext.storage.session.remove('plexPending');
}

/** Ask plex.tv whether the pending PIN was approved yet. */
export async function checkLogin() {
  const { plexPending } = await ext.storage.session.get('plexPending');
  if (!plexPending) return { pending: false };
  if (Date.now() - plexPending.startedAt >= PIN_TIMEOUT_MS) {
    await cancelLogin();
    return { pending: false, error: 'Plex sign-in timed out' };
  }
  const token = await checkPin(await clientId(), plexPending.pinId);
  if (!token) return { pending: true };
  await saveAccount(token);
  await cancelLogin();
  ext.tabs.remove(plexPending.tabId).catch(() => {});
  return { pending: false, done: true };
}

async function saveAccount(token) {
  const cid = await clientId();
  const [user, servers] = await Promise.all([plexUser(cid, token), plexServers(cid, token)]);
  const previous = (await getLocal('plexAuth'))?.servers ?? [];
  const plexAuth = {
    token,
    user: { id: user.id, uuid: user.uuid, username: user.username, title: user.title, thumb: user.thumb },
    servers: servers.map((s) => ({ ...s, enabled: previous.find((p) => p.id === s.id)?.enabled ?? true })),
  };
  await setLocal('plexAuth', plexAuth);
  return plexAuth;
}

export async function refreshServers() {
  const auth = await getLocal('plexAuth');
  if (!auth?.token) throw new Error('Not signed in to Plex');
  return saveAccount(auth.token);
}

export async function setServerEnabled(id, enabled) {
  const auth = await getLocal('plexAuth');
  const server = auth?.servers?.find((s) => s.id === id);
  if (server) {
    server.enabled = enabled;
    await setLocal('plexAuth', auth);
  }
}

export async function logout() {
  await removeLocal('plexAuth');
}
