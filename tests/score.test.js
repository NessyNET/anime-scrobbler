import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeScore } from '../src/lib/score.js';

test('scores are rounded to the format step', () => {
  assert.equal(normalizeScore('POINT_10_DECIMAL', 7.46), 7.5);
  assert.equal(normalizeScore('POINT_10', 7.6), 8);
  assert.equal(normalizeScore('POINT_100', 85), 85);
  assert.equal(normalizeScore('POINT_5', 3), 3);
});

test('zero clears, out-of-range is rejected', () => {
  assert.equal(normalizeScore('POINT_10', 0), 0);
  assert.equal(normalizeScore('POINT_10', 11), null);
  assert.equal(normalizeScore('POINT_3', -1), null);
  assert.equal(normalizeScore('POINT_100', 'abc'), null);
});

test('unknown format falls back to decimal /10', () => {
  assert.equal(normalizeScore(undefined, 8.25), 8.3);
});
