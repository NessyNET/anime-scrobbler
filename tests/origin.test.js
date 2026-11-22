import assert from 'node:assert/strict';
import { test } from 'node:test';
import { originPattern } from '../src/lib/origin.js';

test('builds a single-host pattern from a server address', () => {
  assert.equal(originPattern('http://192.168.1.5:32400'), 'http://192.168.1.5/*');
  assert.equal(originPattern(' https://plex.example.com/web/index.html '), 'https://plex.example.com/*');
  assert.equal(originPattern('nas.local:32400'), 'http://nas.local/*');
});

test('rejects wildcards, other schemes and junk', () => {
  assert.equal(originPattern('*://*/*'), null);
  assert.equal(originPattern('https://*.example.com'), null);
  assert.equal(originPattern('ftp://example.com'), null);
  assert.equal(originPattern(''), null);
  assert.equal(originPattern('http://'), null);
});
