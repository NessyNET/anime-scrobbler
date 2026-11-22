import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideUpdate } from '../src/lib/scrobble.js';

const now = new Date(2026, 9, 18);
const today = { year: 2026, month: 10, day: 18 };
const media = { episodes: 12 };

test('not on list -> watching with start date', () => {
  const d = decideUpdate({ entry: null, media, episode: 1, now });
  assert.deepEqual(d.changes, { status: 'CURRENT', progress: 1, startedAt: today });
});

test('planning -> watching even when starting mid-season', () => {
  const d = decideUpdate({ entry: { status: 'PLANNING', progress: 0 }, media, episode: 4, now });
  assert.equal(d.changes.status, 'CURRENT');
  assert.equal(d.changes.progress, 4);
});

test('watching advances progress, keeps existing start date', () => {
  const d = decideUpdate({ entry: { status: 'CURRENT', progress: 3, startedAt: { year: 2026, month: 1, day: 1 } }, media, episode: 4, now });
  assert.deepEqual(d.changes, { status: 'CURRENT', progress: 4 });
});

test('rewatching an earlier episode does nothing', () => {
  assert.equal(decideUpdate({ entry: { status: 'CURRENT', progress: 6 }, media, episode: 4, now }).action, 'skip');
});

test('final episode completes', () => {
  const d = decideUpdate({ entry: { status: 'CURRENT', progress: 11, startedAt: today }, media, episode: 12, now });
  assert.deepEqual(d.changes, { status: 'COMPLETED', progress: 12, completedAt: today });
});

test('airing show without episode count stays watching', () => {
  const d = decideUpdate({ entry: { status: 'CURRENT', progress: 30 }, media: { episodes: null }, episode: 31, now });
  assert.equal(d.changes.status, 'CURRENT');
});

test('episode beyond the total is rejected', () => {
  assert.equal(decideUpdate({ entry: null, media, episode: 13, now }).action, 'skip');
});

test('completed: episode 1 starts a rewatch, others are ignored', () => {
  const entry = { status: 'COMPLETED', progress: 12, repeat: 0 };
  assert.deepEqual(decideUpdate({ entry, media, episode: 1, now }).changes, { status: 'REPEATING', progress: 1 });
  assert.equal(decideUpdate({ entry, media, episode: 5, now }).action, 'skip');
  assert.equal(decideUpdate({ entry, media, episode: 1, now, settings: { rewatch: false } }).action, 'skip');
});

test('finishing a rewatch completes and bumps repeat', () => {
  const d = decideUpdate({ entry: { status: 'REPEATING', progress: 11, repeat: 1 }, media, episode: 12, now });
  assert.deepEqual(d.changes, { status: 'COMPLETED', progress: 12, repeat: 2 });
});

test('dropped is resumed unless disabled', () => {
  const entry = { status: 'DROPPED', progress: 2 };
  assert.equal(decideUpdate({ entry, media, episode: 3, now }).changes.status, 'CURRENT');
  assert.equal(decideUpdate({ entry, media, episode: 3, now, settings: { resumeDropped: false } }).action, 'skip');
});

test('movie completes in one go', () => {
  const d = decideUpdate({ entry: null, media: { episodes: 1 }, episode: 1, now });
  assert.equal(d.changes.status, 'COMPLETED');
});

test('paused is resumed unless disabled', () => {
  const args = { entry: { status: 'PAUSED', progress: 3 }, media: { episodes: 12 }, episode: 4 };
  assert.equal(decideUpdate(args).changes.status, 'CURRENT');
  assert.deepEqual(decideUpdate({ ...args, settings: { resumeDropped: false } }), { action: 'skip', reason: 'Entry is paused' });
});
