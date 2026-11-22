// Decide how an AniList list entry should change after watching an episode.
// Pure function: no I/O.

export function fuzzyDate(date = new Date()) {
  return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
}

const hasDate = (d) => Boolean(d?.year);

/**
 * @param {object}  p
 * @param {object|null} p.entry    viewer's mediaListEntry (null when not on list)
 * @param {object}  p.media        AniList media (needs `episodes`)
 * @param {number}  p.episode      episode just watched (AniList numbering)
 * @param {Date}    [p.now]
 * @param {object}  [p.settings]   { rewatch: bool, resumeDropped: bool (covers paused and dropped) }
 * @returns {{action:'skip', reason:string} | {action:'save', changes:object, summary:string}}
 */
export function decideUpdate({ entry, media, episode, now = new Date(), settings = {} }) {
  const { rewatch = true, resumeDropped = true } = settings;
  const total = media.episodes ?? null;
  const today = fuzzyDate(now);

  if (!Number.isInteger(episode) || episode < 1) return { action: 'skip', reason: 'No episode number' };
  if (total && episode > total) return { action: 'skip', reason: `Episode ${episode} exceeds ${total} episodes` };

  const status = entry?.status ?? null;
  const progress = entry?.progress ?? 0;
  const finished = total != null && episode >= total;

  if (status === 'COMPLETED') {
    if (!rewatch || episode !== 1) return { action: 'skip', reason: 'Already completed' };
    if (finished) {
      return {
        action: 'save',
        changes: { status: 'COMPLETED', progress: total, repeat: (entry.repeat ?? 0) + 1 },
        summary: 'Rewatched (repeat count +1)',
      };
    }
    return { action: 'save', changes: { status: 'REPEATING', progress: 1 }, summary: 'Started rewatch' };
  }

  if ((status === 'DROPPED' || status === 'PAUSED') && !resumeDropped) {
    return { action: 'skip', reason: `Entry is ${status === 'PAUSED' ? 'paused' : 'dropped'}` };
  }

  if (status === 'REPEATING') {
    if (episode <= progress) return { action: 'skip', reason: `Progress already at ${progress}` };
    if (finished) {
      return {
        action: 'save',
        changes: { status: 'COMPLETED', progress: total, repeat: (entry.repeat ?? 0) + 1 },
        summary: 'Finished rewatch',
      };
    }
    return { action: 'save', changes: { progress: episode }, summary: `Rewatch progress ${episode}` };
  }

  // Not on list, PLANNING, CURRENT, PAUSED, DROPPED.
  if (status === 'CURRENT' && episode <= progress) {
    return { action: 'skip', reason: `Progress already at ${progress}` };
  }
  if ((status === 'PAUSED' || status === 'DROPPED') && episode <= progress) {
    return { action: 'skip', reason: `Progress already at ${progress}` };
  }

  const changes = { progress: Math.max(episode, progress) };
  if (finished) {
    changes.status = 'COMPLETED';
    changes.progress = total;
    if (!hasDate(entry?.completedAt)) changes.completedAt = today;
  } else {
    changes.status = 'CURRENT';
  }
  if (!hasDate(entry?.startedAt)) changes.startedAt = today;

  const summary = finished ? 'Completed' : status === 'CURRENT' ? `Progress ${changes.progress}` : `Watching, progress ${changes.progress}`;
  return { action: 'save', changes, summary };
}
