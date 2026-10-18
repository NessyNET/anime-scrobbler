// Plex account sign-in (PIN flow) for the background.

import { ext } from './browser.js';
import { checkPin, createPin, pinAuthUrl, plexServers, plexUser } from './plex.js';
import { clientId, getLocal, removeLocal, setLocal } from './storage.js';

const PIN_TIMEOUT_MS = 5 * 60 * 1000;

export async function login() {
  const cid = await clientId();
  const pin = await createPin(cid);
  const tab = await ext.tabs.create({ url: pinAuthUrl(cid, pin.code) });
  const deadline = Date.now() + PIN_TIMEOUT_MS;
  let token = null;
  while (!token && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000));
    await clientId(); // extension API call keeps the MV3 service worker alive
    token = await checkPin(cid, pin.id);
  }
  if (!token) throw new Error('Plex sign-in timed out');
  ext.tabs.remove(tab.id).catch(() => {});
  return saveAccount(token);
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
