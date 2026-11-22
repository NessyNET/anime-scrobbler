import * as anilist from './lib/anilist-service.js';
import { ANILIST_PIN_REDIRECT } from './lib/anilist.js';
import { ext } from './lib/browser.js';
import { getMappingIndex, refreshMappings } from './lib/mapping-store.js';
import * as plex from './lib/plex-service.js';
import { ANILIST_CLIENT_ID } from './lib/config.js';
import { getLocal, getSettings, saveSettings, setLocal } from './lib/storage.js';
import { startPlexWebSource } from './sources/plex-web.js';
import { pollSessions } from './sources/plex-sessions.js';
import * as tracker from './tracker.js';

const POLL_ALARM = 'poll-sessions';
const MAPPING_ALARM = 'refresh-mappings';

startPlexWebSource(tracker.handlePlayback);

// AniList sign-in finishes on AniList's PIN page; registered at top level so
// it works even if the service worker restarted while the user was approving.
function onTabUpdated(tabId, changeInfo) {
  if (!changeInfo.url) return;
  anilist
    .handleAuthRedirect(tabId, changeInfo.url)
    .then((done) => done && ext.runtime.sendMessage({ type: 'stateChanged' }).catch(() => {}))
    .catch(async (err) => {
      await anilist.cancelLogin();
      ext.runtime.sendMessage({ type: 'stateChanged', error: `AniList sign-in failed: ${err.message}` }).catch(() => {});
    });
}
// Firefox can filter the event, so the background page is not woken by
// every tab update in the browser. Chromium rejects the filter argument.
try {
  ext.tabs.onUpdated.addListener(onTabUpdated, { urls: [`${ANILIST_PIN_REDIRECT}*`], properties: ['url'] });
} catch {
  ext.tabs.onUpdated.addListener(onTabUpdated);
}

/** Create whichever alarms are missing; existing ones keep their schedule. */
async function scheduleAlarms() {
  const settings = await getSettings();
  const [poll, mapping] = await Promise.all([ext.alarms.get(POLL_ALARM), ext.alarms.get(MAPPING_ALARM)]);
  if (!settings.pollSessions) await ext.alarms.clear(POLL_ALARM);
  else if (!poll) ext.alarms.create(POLL_ALARM, { periodInMinutes: 0.5 });
  if (!mapping) ext.alarms.create(MAPPING_ALARM, { periodInMinutes: 24 * 60 });
}

// Alarms can go missing (extension re-enabled, browser session restore), and
// install/startup events do not cover every case, so check on every start
// of the background page as well.
scheduleAlarms().catch((err) => console.warn('[scrobbler] alarm setup failed', err));

ext.runtime.onInstalled.addListener(async ({ reason }) => {
  await scheduleAlarms();
  getMappingIndex().catch(() => {});
  if (reason === 'install') ext.runtime.openOptionsPage();
});
ext.runtime.onStartup.addListener(scheduleAlarms);

ext.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === POLL_ALARM) return pollSessions(tracker.handlePlayback);
  if (alarm.name === MAPPING_ALARM) return getMappingIndex();
});

// Popup/options never see Plex tokens.
const publicSession = (s) => s && { ...s, token: undefined };

async function status() {
  const [anilistAuth, plexAuth, mappingsInfo, overrides, history, settings] = await Promise.all([
    anilist.getAuth(),
    getLocal('plexAuth'),
    getLocal('mappingsInfo'),
    getLocal('overrides', {}),
    getLocal('history', []),
    getSettings(),
  ]);
  return {
    settings,
    anilist: anilistAuth
      ? { user: anilistAuth.user, expiresAt: anilistAuth.expiresAt, scoreFormat: await anilist.scoreFormat() }
      : null,
    anilistClientId: await getLocal('anilistClientId', ''),
    anilistBuiltInClient: Boolean(ANILIST_CLIENT_ID),
    anilistPending: Boolean(await anilist.pendingLogin()),
    plexPending: Boolean(await plex.pendingLogin()),
    plex: plexAuth
      ? {
          user: plexAuth.user,
          servers: plexAuth.servers.map(({ id, name, owned, enabled }) => ({ id, name, owned, enabled })),
        }
      : null,
    mappingsInfo,
    overrides,
    history,
    sessions: (await tracker.allSessions()).map(publicSession),
  };
}

const handlers = {
  status,
  saveSettings: async ({ patch }) => {
    const settings = await saveSettings(patch);
    await scheduleAlarms();
    return settings;
  },
  anilistLogin: () => anilist.login(),
  anilistCancel: () => anilist.cancelLogin(),
  anilistClientId: ({ clientId }) => setLocal('anilistClientId', String(clientId ?? '').trim()),
  anilistToken: ({ token }) => anilist.loginWithToken(token),
  anilistLogout: () => anilist.logout(),
  plexLogin: () => plex.login(),
  plexCheck: () => plex.checkLogin(),
  plexCancel: () => plex.cancelLogin(),
  plexLogout: () => plex.logout(),
  plexRefresh: () => plex.refreshServers(),
  plexServerEnabled: ({ id, enabled }) => plex.setServerEnabled(id, enabled),
  pollNow: () => pollSessions(tracker.handlePlayback),
  refreshMappings: async () => {
    await refreshMappings();
    return getLocal('mappingsInfo');
  },
  search: ({ query }) => anilist.search(query),
  scrobbleNow: ({ key }) => tracker.scrobbleNow(key),
  setScore: ({ key, score }) => tracker.setScore(key, score),
  setOverride: ({ key, anilistId, offset }) => tracker.setOverride(key, anilistId, offset),
  removeOverride: ({ id }) => tracker.removeOverride(id),
  dismiss: ({ key }) => tracker.dismiss(key),
};

ext.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = handlers[message?.type];
  if (!handler) return false;
  Promise.resolve()
    .then(() => handler(message))
    .then(
      (result) => sendResponse({ ok: true, result }),
      (err) => sendResponse({ ok: false, error: err?.message ?? String(err) }),
    );
  return true;
});
