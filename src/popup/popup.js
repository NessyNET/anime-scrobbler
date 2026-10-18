import { ext } from '../lib/browser.js';
import { STATUS_LABEL, call, h, onStateChanged, timeAgo } from '../ui/api.js';
import { createScoreWidget } from './score-widget.js';

const app = document.getElementById('app');
const enabledToggle = document.getElementById('enabled');
let state = null;
let picker = null; // { key, query, results, offset, busy }
let lastError = null;

document.getElementById('open-options').addEventListener('click', () => {
  ext.runtime.openOptionsPage();
  window.close();
});

enabledToggle.addEventListener('change', async () => {
  await call('saveSettings', { patch: { enabled: enabledToggle.checked } });
  refresh();
});

const STATUS_PILL = {
  resolving: ['Matching…', ''],
  watching: ['Watching', ''],
  scrobbled: ['Synced', 'ok'],
  skipped: ['No change', ''],
  confirm: ['Needs confirmation', 'warn'],
  unmatched: ['No match', 'warn'],
  ignored: ['Ignored', ''],
  error: ['Error', 'err'],
};

function episodeLabel(item) {
  if (!item || item.type === 'movie') return item?.year ? `Movie · ${item.year}` : 'Movie';
  const ep = `S${item.season}E${item.episode ?? '?'}`;
  return item.episodeTitle ? `${ep} · ${item.episodeTitle}` : ep;
}

function entryLine(match) {
  const e = match.entry;
  const total = match.episodes ?? '?';
  if (!e) return `Not on your list · episode ${match.episode}/${total}`;
  return `${STATUS_LABEL[e.status] ?? e.status} · ${e.progress}/${total} on AniList · this is ep ${match.episode}`;
}

function renderSetup() {
  if (state.anilist) return null;
  return h(
    'div',
    { class: 'card banner' },
    h('strong', {}, 'Connect AniList to start syncing'),
    h('p', { class: 'muted small' }, 'Detection works already; updates need your AniList account.'),
    h('button', { class: 'primary', onclick: () => ext.runtime.openOptionsPage() }, 'Open settings'),
  );
}

function renderNowPlaying(session) {
  if (!session) {
    return h(
      'div',
      { class: 'card empty' },
      h('strong', {}, 'Nothing playing'),
      h(
        'p',
        { class: 'muted small' },
        'Play an episode in Plex Web' + (state.plex ? ' or on any device using your server' : '') + '.',
      ),
    );
  }
  const { item, match } = session;
  const [label, tone] = STATUS_PILL[session.status] ?? [session.status, ''];
  const pct = session.duration ? Math.min(100, (100 * (session.time ?? 0)) / session.duration) : 0;

  const card = h(
    'div',
    { class: 'card now' },
    h(
      'div',
      { class: 'row', style: 'align-items:flex-start' },
      match?.cover ? h('img', { class: 'cover', src: match.cover, alt: '' }) : h('div', { class: 'cover' }),
      h(
        'div',
        { class: 'grow' },
        h(
          'div',
          { class: 'title' },
          match ? h('a', { href: match.siteUrl, target: '_blank' }, match.title) : item?.title ?? 'Resolving…',
        ),
        h(
          'div',
          { class: 'source muted small' },
          `Plex: ${item?.title ?? ''} — ${episodeLabel(item)}`,
        ),
        h('span', { class: `pill ${tone}` }, label),
        session.state === 'paused' ? h('span', { class: 'pill', style: 'margin-left:4px' }, 'Paused') : null,
        session.state === 'stopped' ? h('span', { class: 'pill', style: 'margin-left:4px' }, 'Stopped') : null,
        match ? h('div', { class: 'small muted', style: 'margin-top:4px' }, entryLine(match)) : null,
      ),
    ),
    h(
      'div',
      { class: 'progress', role: 'progressbar', 'aria-valuenow': Math.round(pct), 'aria-valuemin': 0, 'aria-valuemax': 100 },
      h('div', { class: 'bar', style: `width:${pct}%` }),
      h('div', { class: 'mark', style: `left:${state.settings.threshold}%`, title: `Syncs at ${state.settings.threshold}%` }),
    ),
    h(
      'div',
      { class: 'small muted' },
      `${Math.round(pct)}% watched · syncs at ${state.settings.threshold}%` + (session.device ? ` · ${session.device}` : ''),
    ),
    session.message ? h('div', { class: 'message small' }, session.message) : null,
    renderScore(session),
    h(
      'div',
      { class: 'actions' },
      match && session.status !== 'scrobbled' && state.anilist
        ? h('button', { class: 'primary', onclick: () => act(() => call('scrobbleNow', { key: session.key })) }, 'Sync now')
        : null,
      item
        ? h(
            'button',
            { onclick: () => openPicker(session) },
            match ? 'Wrong match?' : 'Choose match',
          )
        : null,
      h('button', { class: 'link', onclick: () => act(() => call('dismiss', { key: session.key })) }, 'Dismiss'),
    ),
  );
  if (picker?.key === session.key) card.append(renderPicker(session));
  return card;
}

let scoreWidget = null;

function renderScore(session) {
  const { match } = session;
  if (!match || !state.anilist) return null;
  const formatName = state.anilist.scoreFormat;
  if (
    !scoreWidget ||
    scoreWidget.sessionKey !== session.key ||
    scoreWidget.mediaId !== match.mediaId ||
    scoreWidget.formatName !== formatName
  ) {
    scoreWidget?.flush();
    scoreWidget = createScoreWidget({ sessionKey: session.key, mediaId: match.mediaId, formatName, onSaved: refresh });
  }
  scoreWidget.sync(match.entry);
  return scoreWidget.el;
}

// An edit that hasn't settled yet is saved when the popup closes.
window.addEventListener('pagehide', () => scoreWidget?.flush());

function renderPicker(session) {
  const isMovie = session.item?.type === 'movie';
  const input = h('input', { type: 'search', value: picker.query, 'aria-label': 'Search AniList' });
  const offset = h('input', {
    type: 'number',
    value: picker.offset,
    style: 'width:64px',
    'aria-label': 'Episode offset',
    title: 'Subtracted from the Plex episode number (e.g. 12 if Plex calls episode 1 of this entry "13")',
  });
  offset.addEventListener('input', () => (picker.offset = offset.value));
  const form = h(
    'form',
    {
      onsubmit: async (e) => {
        e.preventDefault();
        picker.query = input.value;
        picker.busy = true;
        render();
        try {
          picker.results = await call('search', { query: picker.query });
          picker.error = null;
        } catch (err) {
          picker.error = err.message;
        }
        picker.busy = false;
        render();
      },
    },
    input,
    h('button', { type: 'submit' }, picker.busy ? '…' : 'Search'),
  );
  queueMicrotask(() => input.focus());
  const label = isMovie
    ? `Applies to this movie.`
    : `Applies to all episodes of ${session.item.title} season ${session.item.season}.`;
  return h(
    'div',
    { class: 'picker' },
    form,
    isMovie ? null : h('label', { class: 'row small muted' }, 'Episode offset', offset),
    h('div', { class: 'small muted' }, label),
    picker.error ? h('div', { class: 'small', style: 'color:var(--err)' }, picker.error) : null,
    h(
      'div',
      { class: 'results' },
      (picker.results ?? []).map((m) =>
        h(
          'button',
          {
            class: 'result',
            onclick: async () => {
              const key = picker.key;
              const chosenOffset = picker.offset;
              picker = null;
              await act(() => call('setOverride', { key, anilistId: m.id, offset: chosenOffset }));
            },
          },
          h('img', { class: 'cover sm', src: m.coverImage?.medium ?? '', alt: '' }),
          h(
            'div',
            { class: 'grow' },
            h('div', { class: 'ellipsis' }, m.title.userPreferred),
            h(
              'div',
              { class: 'small muted' },
              [m.format, m.startDate?.year, m.episodes ? `${m.episodes} eps` : null].filter(Boolean).join(' · '),
            ),
          ),
        ),
      ),
    ),
    h('button', { class: 'link small', onclick: () => ((picker = null), render()) }, 'Cancel'),
  );
}

function openPicker(session) {
  picker = { key: session.key, query: session.item.title, results: null, offset: 0, busy: false };
  render();
  picker.busy = true;
  call('search', { query: picker.query })
    .then((results) => picker && (picker.results = results))
    .catch((err) => picker && (picker.error = err.message))
    .finally(() => {
      if (picker) picker.busy = false;
      render();
    });
}

function renderOthers(sessions) {
  if (sessions.length < 2) return null;
  return h(
    'div',
    {},
    h('h2', {}, 'Also seen'),
    h(
      'div',
      { class: 'sessions-more' },
      sessions.slice(1, 4).map((s) =>
        h(
          'div',
          { class: 'row small' },
          h('span', { class: 'grow ellipsis' }, `${s.match?.title ?? s.item?.title ?? '…'} — ${episodeLabel(s.item)}`),
          h('span', { class: 'pill' }, STATUS_PILL[s.status]?.[0] ?? s.status),
        ),
      ),
    ),
  );
}

function renderHistory() {
  if (!state.history.length) return null;
  return h(
    'div',
    {},
    h('h2', {}, 'Recently synced'),
    h(
      'div',
      { class: 'history' },
      state.history.slice(0, 5).map((r) =>
        h(
          'div',
          { class: 'row' },
          h('img', { class: 'cover sm', src: r.cover ?? '', alt: '' }),
          h(
            'div',
            { class: 'grow' },
            h('a', { class: 'ellipsis', style: 'display:block', href: r.siteUrl, target: '_blank' }, r.title),
            h('div', { class: 'small muted' }, `Ep ${r.episode}${r.episodes ? `/${r.episodes}` : ''} · ${r.summary} · ${timeAgo(r.at)}`),
          ),
        ),
      ),
    ),
  );
}

function render() {
  if (!state) return;
  enabledToggle.checked = state.settings.enabled;
  const sessions = state.sessions;
  const current = picker ? sessions.find((s) => s.key === picker.key) ?? sessions[0] : sessions[0];
  const ordered = current ? [current, ...sessions.filter((s) => s !== current)] : sessions;
  app.replaceChildren(
    ...[
      lastError ? h('div', { class: 'card small', style: 'color:var(--err)' }, lastError) : null,
      renderSetup(),
      !state.settings.enabled ? h('div', { class: 'card small muted' }, 'Auto-sync is off. Detection continues; use “Sync now” to update manually.') : null,
      renderNowPlaying(current),
      renderOthers(ordered),
      renderHistory(),
    ].filter(Boolean),
  );
}

async function act(fn) {
  lastError = null;
  try {
    await fn();
  } catch (err) {
    lastError = err.message;
  }
  await refresh();
}

async function refresh() {
  try {
    state = await call('status');
  } catch (err) {
    app.replaceChildren(h('p', { class: 'muted' }, `Background not ready: ${err.message}`));
    return;
  }
  // Don't clobber the search box while the user is typing.
  if (!document.activeElement?.closest('.picker, .score input')) render();
}

onStateChanged(refresh);
setInterval(refresh, 5000);
refresh();
