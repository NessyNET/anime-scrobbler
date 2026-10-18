// Score control for the popup. The element is created once per playback and
// reused across popup re-renders, so it never jumps or loses focus; edits
// are saved only after the value settles.

import { scoreFormat } from '../lib/score.js';
import { call, h } from '../ui/api.js';
import { createSettler } from '../ui/settle.js';

const SETTLE_MS = 1200;
const SMILEYS = [
  ['☹️', 'Disliked'],
  ['😐', 'Neutral'],
  ['🙂', 'Liked'],
];

export function createScoreWidget({ sessionKey, mediaId, formatName, onSaved }) {
  const format = scoreFormat(formatName);
  let saved = 0; // score on AniList
  let draft = null; // local value not yet confirmed by AniList
  let finished = false;
  let savedFlash = null;

  const label = h('span', { class: 'score-label small' });
  const status = h('span', { class: 'score-status small muted', 'aria-live': 'polite' });
  const clear = h('button', { class: 'link small', onclick: () => change(0, { now: true }) }, 'Clear');

  const settler = createSettler({
    delay: SETTLE_MS,
    save: (score) => call('setScore', { key: sessionKey, score }),
    onState: (state, value, err) => {
      clearTimeout(savedFlash);
      if (state === 'saved') {
        saved = value;
        if (!settler.busy) draft = null;
        savedFlash = setTimeout(() => paint(), 1500);
        paint('Saved');
        onSaved?.();
      } else if (state === 'error') {
        draft = null;
        paint(`Failed: ${err.message}`, true);
      } else {
        paint(state === 'saving' ? 'Saving…' : 'Unsaved');
      }
    },
  });

  function change(value, { now = false } = {}) {
    draft = value;
    settler.set(value);
    if (now) settler.flush();
  }

  const current = () => draft ?? saved;
  let control;
  let buttons = [];
  let input = null;

  if (format.kind === 'number') {
    input = h('input', {
      type: 'number',
      min: 0,
      max: format.max,
      step: format.step,
      placeholder: '–',
      'aria-label': `Score out of ${format.max}`,
    });
    input.addEventListener('input', () => {
      if (input.value === '') return settler.cancel(); // mid-edit; decide on blur
      const n = Number(input.value);
      if (!Number.isFinite(n) || n < 0 || n > format.max) {
        settler.cancel();
        return paint(`0–${format.max}`, true);
      }
      change(n);
    });
    input.addEventListener('keydown', (e) => e.key === 'Enter' && input.blur());
    input.addEventListener('blur', () => {
      if (input.value === '' && saved) change(0);
      settler.flush();
    });
    control = h('div', { class: 'score-number' }, input, h('span', { class: 'muted small' }, format.label));
  } else {
    const faces = format.kind === 'stars' ? [1, 2, 3, 4, 5].map((n) => ['★', `${n} of 5`]) : SMILEYS;
    buttons = faces.map(([glyph, name], i) =>
      h(
        'button',
        {
          class: format.kind === 'stars' ? 'star' : 'smiley',
          'aria-label': name,
          // Clicking the selected value again clears the score.
          onclick: () => change(current() === i + 1 ? 0 : i + 1),
        },
        glyph,
      ),
    );
    control = h('div', { class: 'score-icons', role: 'group', 'aria-label': 'Score' }, buttons);
  }

  const el = h('div', { class: 'score' }, label, control, h('span', { class: 'score-side' }, status, clear));

  function paint(message, isError = false) {
    const value = current();
    label.textContent = finished && !value ? 'Rate it' : 'Your score';
    label.classList.toggle('prompt', finished && !value);
    if (input && document.activeElement !== input) input.value = value ? String(value) : '';
    buttons.forEach((b, i) => {
      const on = format.kind === 'stars' ? i + 1 <= value : i + 1 === value;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(i + 1 === value));
    });
    status.textContent = message ?? '';
    status.classList.toggle('err', isError);
    clear.hidden = Boolean(message) || !value || format.kind !== 'number';
  }

  return {
    el,
    sessionKey,
    mediaId,
    formatName,
    /** Take the latest entry from the background without clobbering edits. */
    sync(entry) {
      finished = entry?.status === 'COMPLETED';
      if (!settler.busy) {
        saved = entry?.score ?? 0;
        draft = null;
        paint(status.textContent === 'Saved' ? 'Saved' : undefined);
      }
    },
    /** Save any unsettled edit right away (popup closing). */
    flush: () => settler.flush(),
  };
}
