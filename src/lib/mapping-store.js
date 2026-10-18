// Downloads, caches and refreshes the ID mapping tables.

import { idbGet, idbSet } from './idb.js';
import { ANIME_LISTS_URL, FRIBB_URL, MAPPINGS_FORMAT, buildMappingIndex, parseAnimeListsXml } from './mappings.js';
import { setLocal } from './storage.js';

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
let memory = null;
let pending = null;

async function download() {
  const [xmlRes, fribbRes] = await Promise.all([fetch(ANIME_LISTS_URL), fetch(FRIBB_URL)]);
  if (!xmlRes.ok || !fribbRes.ok) throw new Error(`Mapping download failed (${xmlRes.status}/${fribbRes.status})`);
  const index = buildMappingIndex(parseAnimeListsXml(await xmlRes.text()), await fribbRes.json());
  index.updatedAt = Date.now();
  await idbSet('mappings', index);
  await setLocal('mappingsInfo', {
    updatedAt: index.updatedAt,
    entries: Object.keys(index.anime).length,
    anilist: Object.keys(index.anidbToAnilist).length,
  });
  memory = index;
  return index;
}

export function refreshMappings() {
  pending ??= download().finally(() => {
    pending = null;
  });
  return pending;
}

/** Mapping index, downloading it on first use. Returns null if unavailable. */
export async function getMappingIndex() {
  if (!memory) {
    const stored = await idbGet('mappings').catch(() => null);
    if (stored?.format === MAPPINGS_FORMAT) memory = stored;
  }
  if (!memory) {
    try {
      return await refreshMappings();
    } catch (err) {
      console.warn('[scrobbler] mappings unavailable', err);
      return null;
    }
  }
  if (Date.now() - (memory.updatedAt ?? 0) > MAX_AGE_MS) {
    refreshMappings().catch((err) => console.warn('[scrobbler] mapping refresh failed', err));
  }
  return memory;
}
