import { ANILIST_PIN_REDIRECT } from '../lib/anilist.js';
import { ext } from '../lib/browser.js';
import { originPattern } from '../lib/origin.js';
import { call, h, onStateChanged, timeAgo } from '../ui/api.js';

const app = document.getElementById('app');
const errorBox = document.getElementById('error');
let state = null;
let busy = {};

function showError(message) {
  errorBox.hidden = !message;
  errorBox.textContent = message ?? '';
}

async function run(name, fn) {
  busy[name] = true;
  showError(null);
  render();
  try {
    return await fn();
  } catch (err) {
    showError(err.message);
  } finally {
    busy[name] = false;
    await refresh();
  }
}

function copyButton(text) {
  return h(
    'button',
    {
      class: 'small',
      onclick: async (e) => {
        await navigator.clipboard.writeText(text);
        e.target.textContent = 'Copied';
        setTimeout(() => (e.target.textContent = 'Copy'), 1500);
      },
    },
    'Copy',
  );
}

function sectionAniList() {
  const a = state.anilist;
  if (a) {
    return h(
      'section',
      { class: 'card' },
      h('h2', {}, 'AniList', h('span', { class: 'pill ok' }, 'Connected')),
      h(
        'div',
        { class: 'account' },
        a.user.avatar ? h('img', { src: a.user.avatar, alt: '' }) : null,
        h(
          'div',
          { class: 'grow' },
          h('a', { href: a.user.url, target: '_blank' }, a.user.name),
          a.expiresAt ? h('div', { class: 'small muted' }, `Token valid until ${new Date(a.expiresAt).toLocaleDateString()}`) : null,
        ),
        h('button', { onclick: () => run('alOut', () => call('anilistLogout')) }, 'Disconnect'),
      ),
    );
  }

  const clientInput = h('input', { type: 'text', value: state.anilistClientId, placeholder: 'Client ID, e.g. 12345', inputmode: 'numeric' });
  const tokenInput = h('input', { type: 'password', placeholder: 'Paste token' });
  const hasClient = state.anilistBuiltInClient || state.anilistClientId;
  const connect = state.anilistPending
    ? h(
        'div',
        { class: 'inline' },
        h('span', { class: 'grow' }, 'Approve access in the AniList tab. This page updates by itself.'),
        h('button', { onclick: () => run('alLogin', () => call('anilistLogin')) }, 'Reopen tab'),
        h('button', { class: 'link', onclick: () => run('alCancel', () => call('anilistCancel')) }, 'Cancel'),
      )
    : h('button', { class: 'primary', disabled: !hasClient, onclick: () => run('alLogin', () => call('anilistLogin')) }, 'Connect AniList');

  return h(
    'section',
    { class: 'card' },
    h('h2', {}, 'AniList', h('span', { class: 'pill warn' }, 'Not connected')),
    h(
      'p',
      { class: 'muted' },
      hasClient
        ? 'Opens AniList so you can approve access. Afterwards it is listed under Settings → Apps on AniList, where you can revoke it.'
        : 'No AniList client is set up yet. Add one under “Use your own AniList client” below.',
    ),
    connect,
    h(
      'details',
      { open: !hasClient },
      h('summary', {}, 'Use your own AniList client'),
      h(
        'ol',
        { class: 'steps' },
        h('li', {}, 'Open ', h('a', { href: 'https://anilist.co/settings/developer', target: '_blank' }, 'anilist.co/settings/developer'), ' and choose “Create New Client”.'),
        h('li', {}, 'Set Redirect URL to:', h('div', { class: 'inline' }, h('code', {}, ANILIST_PIN_REDIRECT), copyButton(ANILIST_PIN_REDIRECT))),
        h(
          'li',
          {},
          'Paste the Client ID (not the secret, which isn’t needed):',
          h('div', { class: 'inline' }, clientInput, h('button', { onclick: () => run('alId', () => call('anilistClientId', { clientId: clientInput.value })) }, 'Save')),
        ),
      ),
      h('p', { class: 'small muted' }, 'If automatic sign-in fails, AniList shows a token on its page after you approve. Paste it here:'),
      h('div', { class: 'inline' }, tokenInput, h('button', { onclick: () => run('alTok', () => call('anilistToken', { token: tokenInput.value })) }, 'Save token')),
    ),
  );
}

function sectionPlex() {
  const p = state.plex;
  const intro = h(
    'p',
    { class: 'muted' },
    'Playback in Plex Web is detected automatically, no sign-in needed. Sign in to also detect playback on your TV, phone and other apps (servers you own).',
  );
  if (!p) {
    return h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Plex', h('span', { class: 'pill' }, 'Plex Web only')),
      intro,
      state.plexPending
        ? h(
            'div',
            { class: 'inline' },
            h('span', { class: 'grow' }, 'Approve access in the Plex tab. This page updates by itself.'),
            h('button', { onclick: () => run('plex', () => call('plexLogin')) }, 'Reopen tab'),
            h('button', { class: 'link', onclick: () => run('plexCancel', () => call('plexCancel')) }, 'Cancel'),
          )
        : h('button', { class: 'primary', disabled: busy.plex, onclick: () => run('plex', () => call('plexLogin')) }, 'Sign in with Plex'),
    );
  }
  return h(
    'section',
    { class: 'card' },
    h('h2', {}, 'Plex', h('span', { class: 'pill ok' }, 'Signed in')),
    intro,
    h(
      'div',
      { class: 'account' },
      p.user.thumb ? h('img', { src: p.user.thumb, alt: '' }) : null,
      h('div', { class: 'grow' }, p.user.title || p.user.username),
      h('button', { disabled: busy.plexR, onclick: () => run('plexR', () => call('plexRefresh')) }, 'Refresh servers'),
      h('button', { onclick: () => run('plexOut', () => call('plexLogout')) }, 'Sign out'),
    ),
    toggleField('pollSessions', 'Detect playback on other devices', 'Checks your servers’ Now Playing every 30 seconds.'),
    h(
      'table',
      {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Server'), h('th', {}, 'Access'), h('th', {}, 'Watch'))),
      h(
        'tbody',
        {},
        p.servers.map((s) =>
          h(
            'tr',
            {},
            h('td', {}, s.name),
            h('td', { class: 'muted' }, s.owned ? 'Owner' : 'Shared with you (Plex Web only)'),
            h('td', {}, s.owned ? switchInput(s.enabled !== false, (v) => run('srv', () => call('plexServerEnabled', { id: s.id, enabled: v })), `Watch ${s.name}`) : '—'),
          ),
        ),
      ),
    ),
  );
}

function switchInput(checked, onchange, label) {
  const input = h('input', { type: 'checkbox', 'aria-label': label });
  input.checked = checked;
  input.addEventListener('change', () => onchange(input.checked));
  return h('label', { class: 'switch' }, input, h('span'));
}

function saveSetting(patch) {
  return run('settings', () => call('saveSettings', { patch }));
}

function toggleField(key, label, hint) {
  return h(
    'div',
    { class: 'field' },
    h('div', { class: 'label' }, label, hint ? h('span', { class: 'muted' }, hint) : null),
    switchInput(state.settings[key], (v) => saveSetting({ [key]: v }), label),
  );
}

function sectionBehaviour() {
  const s = state.settings;
  const value = h('strong', {}, `${s.threshold}%`);
  const range = h('input', { type: 'range', min: 50, max: 100, step: 5, value: s.threshold, 'aria-label': 'Watch threshold' });
  range.addEventListener('input', () => (value.textContent = `${range.value}%`));
  range.addEventListener('change', () => saveSetting({ threshold: Number(range.value) }));
  const libs = h('input', { type: 'text', value: s.libraries, placeholder: 'All libraries', style: 'width:220px' });
  libs.addEventListener('change', () => saveSetting({ libraries: libs.value }));
  return h(
    'section',
    { class: 'card' },
    h('h2', {}, 'Syncing'),
    toggleField('enabled', 'Sync automatically', 'When off, use “Sync now” in the popup.'),
    h(
      'div',
      { class: 'field' },
      h('div', { class: 'label' }, 'Count an episode as watched at', h('span', { class: 'muted' }, 'Share of the runtime that must be played.')),
      range,
      value,
    ),
    h(
      'div',
      { class: 'field' },
      h('div', { class: 'label' }, 'Only these Plex libraries', h('span', { class: 'muted' }, 'Comma separated, e.g. “Anime, Anime Movies”. Empty = all.')),
      libs,
    ),
    toggleField('rewatch', 'Track rewatches', 'Episode 1 of a completed show starts a rewatch.'),
    toggleField('resumeDropped', 'Resume paused/dropped shows', 'Watching a new episode moves them back to Watching.'),
    toggleField('titleFallback', 'Search by title when IDs don’t map', 'Only for items Plex tags as Anime/Animation, or in a library listed above.'),
    toggleField('autoLowConfidence', 'Sync uncertain title matches without asking'),
    toggleField('notifications', 'Show a notification after each sync'),
  );
}

// Compared by scheme + host: browsers may report granted origins without the
// path the manifest declares.
const hostOf = (pattern) => pattern.replace(/^([^/]*\/\/[^/]*)\/.*$/, '$1/*');
const BUILT_IN_ORIGINS = new Set((ext.runtime.getManifest().host_permissions ?? []).map(hostOf));

function sectionCustomServers() {
  const list = h('div', {}, h('span', { class: 'muted small' }, 'Checking…'));
  ext.permissions.getAll().then(({ origins = [] }) => {
    const extra = origins.filter((o) => !BUILT_IN_ORIGINS.has(hostOf(o)));
    if (!extra.length) return list.replaceChildren(h('span', { class: 'muted small' }, 'No extra addresses allowed.'));
    list.replaceChildren(
      ...extra.map((origin) =>
        h(
          'div',
          { class: 'inline' },
          h('code', { class: 'grow' }, /^(\*:\/\/\*\/\*|<all_urls>)$/.test(origin) ? 'All sites (granted by an earlier version)' : origin.replace(/\/\*$/, '')),
          h(
            'button',
            {
              class: 'link',
              onclick: async () => {
                await ext.permissions.remove({ origins: [origin] });
                render();
              },
            },
            'Remove',
          ),
        ),
      ),
    );
  });

  const input = h('input', { type: 'text', placeholder: 'http://192.168.1.5:32400', style: 'width:260px', 'aria-label': 'Server address' });
  const add = async (e) => {
    e.preventDefault();
    const pattern = originPattern(input.value);
    if (!pattern) return showError('Enter a server address such as http://192.168.1.5:32400 or https://plex.example.com');
    showError(null);
    // Must be requested straight from the user gesture, before any await.
    const ok = await ext.permissions.request({ origins: [pattern] });
    if (!ok) showError('Permission was not granted');
    render();
  };
  return h(
    'section',
    { class: 'card' },
    h('h2', {}, 'Local or custom server addresses'),
    h(
      'p',
      { class: 'muted' },
      'Playback at app.plex.tv works out of the box, because it reaches your server through *.plex.direct, which is already allowed. Add an address only if you open Plex directly at one (http://192.168.x.x:32400, a reverse proxy domain…), or if app.plex.tv reaches your server through one (a custom server access URL, or http://127.0.0.1 when the server runs on this computer). Access is granted for that host only.',
    ),
    h('form', { class: 'inline', onsubmit: add }, input, h('button', { type: 'submit' }, 'Allow this address')),
    list,
  );
}

function sectionOverrides() {
  const entries = Object.entries(state.overrides);
  return h(
    'section',
    { class: 'card' },
    h('h2', {}, 'Manual matches'),
    entries.length
      ? h(
          'table',
          {},
          h('thead', {}, h('tr', {}, h('th', {}, 'Plex'), h('th', {}, 'AniList'), h('th', {}, 'Offset'), h('th'))),
          h(
            'tbody',
            {},
            entries.map(([id, o]) =>
              h(
                'tr',
                {},
                h('td', {}, `${o.plexTitle ?? id}${o.season != null ? ` · season ${o.season}` : ''}`),
                h('td', {}, h('a', { href: `https://anilist.co/anime/${o.anilistId}`, target: '_blank' }, o.title ?? o.anilistId)),
                h('td', {}, String(o.offset ?? 0)),
                h('td', {}, h('button', { class: 'link', onclick: () => run('ovr', () => call('removeOverride', { id })) }, 'Remove')),
              ),
            ),
          ),
        )
      : h('p', { class: 'muted' }, 'None. Use “Wrong match?” in the popup to fix a show; it is remembered here.'),
  );
}

function sectionData() {
  const info = state.mappingsInfo;
  return h(
    'section',
    { class: 'card' },
    h('h2', {}, 'Matching data'),
    h(
      'p',
      { class: 'muted' },
      'Maps TVDB / TMDB / IMDb / AniDB ids to AniList using the community ',
      h('a', { href: 'https://github.com/Anime-Lists/anime-lists', target: '_blank' }, 'Anime-Lists'),
      ' and ',
      h('a', { href: 'https://github.com/Fribb/anime-lists', target: '_blank' }, 'Fribb'),
      ' datasets. Refreshed weekly.',
    ),
    h(
      'div',
      { class: 'inline' },
      h('span', { class: 'grow' }, info ? `${info.anilist.toLocaleString()} AniList ids · updated ${timeAgo(info.updatedAt)}` : 'Not downloaded yet'),
      h('button', { disabled: busy.maps, onclick: () => run('maps', () => call('refreshMappings')) }, busy.maps ? 'Downloading…' : 'Update now'),
    ),
  );
}

function sectionHistory() {
  if (!state.history.length) return null;
  return h(
    'section',
    { class: 'card' },
    h('h2', {}, 'Sync history'),
    h(
      'table',
      {},
      h('thead', {}, h('tr', {}, h('th', {}, 'When'), h('th', {}, 'Anime'), h('th', {}, 'Episode'), h('th', {}, 'Result'))),
      h(
        'tbody',
        {},
        state.history.slice(0, 30).map((r) =>
          h(
            'tr',
            {},
            h('td', { class: 'muted' }, timeAgo(r.at)),
            h('td', {}, h('a', { href: r.siteUrl, target: '_blank' }, r.title)),
            h('td', {}, `${r.episode}${r.episodes ? `/${r.episodes}` : ''}`),
            h('td', {}, r.summary),
          ),
        ),
      ),
    ),
  );
}

function render() {
  if (!state) return;
  app.replaceChildren(
    ...[sectionAniList(), sectionPlex(), sectionBehaviour(), sectionCustomServers(), sectionOverrides(), sectionData(), sectionHistory()].filter(Boolean),
  );
}

// While a Plex sign-in is pending this page asks the background to check the
// PIN; reopening the page within the time limit picks the sign-in back up.
let plexPoll = null;
let plexChecking = false;

async function checkPlexLogin() {
  if (plexChecking) return;
  plexChecking = true;
  try {
    const result = await call('plexCheck');
    if (result.error) showError(result.error);
    if (!result.pending) await refresh();
  } catch (err) {
    showError(err.message);
  } finally {
    plexChecking = false;
  }
}

function syncPlexPoll() {
  if (state.plexPending && !plexPoll) plexPoll = setInterval(checkPlexLogin, 2000);
  if (!state.plexPending && plexPoll) {
    clearInterval(plexPoll);
    plexPoll = null;
  }
}

async function refresh() {
  try {
    state = await call('status');
    syncPlexPoll();
    render();
  } catch (err) {
    showError(`Background not ready: ${err.message}`);
  }
}

onStateChanged((msg) => {
  if (msg.error) showError(msg.error);
  // Avoid re-rendering under the user's cursor in text fields.
  if (!document.activeElement?.matches('input[type=text], input[type=password]')) refresh();
});
refresh();
