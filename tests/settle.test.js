import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSettler } from '../src/ui/settle.js';

const tick = () => new Promise((r) => setImmediate(r));

test('rapid changes save only the final value after it settles', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const saves = [];
  const s = createSettler({ delay: 1000, save: async (v) => saves.push(v) });
  for (const v of [7, 7.5, 8, 8.5]) {
    s.set(v);
    t.mock.timers.tick(300);
  }
  assert.deepEqual(saves, []);
  t.mock.timers.tick(1000);
  await tick();
  assert.deepEqual(saves, [8.5]);
});

test('flush saves immediately', async () => {
  const saves = [];
  const s = createSettler({ delay: 10_000, save: async (v) => saves.push(v) });
  s.set(3);
  await s.flush();
  assert.deepEqual(saves, [3]);
});

test('a change during an in-flight save is saved afterwards', async () => {
  const saves = [];
  let release;
  const s = createSettler({
    delay: 10_000,
    save: (v) => {
      saves.push(v);
      return saves.length === 1 ? new Promise((r) => (release = r)) : Promise.resolve();
    },
  });
  s.set(1);
  const first = s.flush();
  await tick();
  s.set(2);
  const second = s.flush();
  release();
  await Promise.all([first, second]);
  assert.deepEqual(saves, [1, 2]);
});

test('reports states and errors', async () => {
  const states = [];
  const s = createSettler({
    delay: 10,
    save: async () => {
      throw new Error('nope');
    },
    onState: (state, value, err) => states.push([state, value, err?.message]),
  });
  s.set(5);
  await s.flush();
  assert.deepEqual(states, [['pending', 5, undefined], ['saving', 5, undefined], ['error', 5, 'nope']]);
  assert.equal(s.busy, false);
});
