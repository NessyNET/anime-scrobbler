// Title normalisation and fuzzy comparison used when falling back to
// AniList title search.

const SEASON_PATTERNS = [
  /\b(\d+)(?:st|nd|rd|th)\s+season\b/i,
  /\bseason\s+(\d+)\b/i,
  /\bs(\d+)\b/i,
  /\bpart\s+(\d+)\b/i,
];

export function normalizeTitle(title) {
  return String(title ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\b(the|a|an)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Plex show titles often carry a year suffix: "Dororo (2019)".
export function stripYear(title) {
  return String(title ?? '').replace(/\s*\((19|20)\d{2}\)\s*$/, '').trim();
}

export function seasonFromTitle(title) {
  for (const re of SEASON_PATTERNS) {
    const m = re.exec(title ?? '');
    if (m) return Number(m[1]);
  }
  return null;
}

function bigrams(s) {
  const out = new Map();
  const padded = ` ${s} `;
  for (let i = 0; i < padded.length - 1; i++) {
    const bg = padded.slice(i, i + 2);
    out.set(bg, (out.get(bg) ?? 0) + 1);
  }
  return out;
}

// Sørensen–Dice coefficient over character bigrams, 0..1.
export function similarity(a, b) {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ba = bigrams(na);
  const bb = bigrams(nb);
  let overlap = 0;
  let total = 0;
  for (const [bg, n] of ba) {
    total += n;
    overlap += Math.min(n, bb.get(bg) ?? 0);
  }
  for (const n of bb.values()) total += n;
  return (2 * overlap) / total;
}

export function mediaTitles(media) {
  const t = media.title ?? {};
  return [t.romaji, t.english, t.native, t.userPreferred, ...(media.synonyms ?? [])].filter(Boolean);
}

const PART_SPLIT = /\s*(?::|\s-\s|\s–\s)\s*/;
export const PARTIAL_MATCH_CAP = 0.9;

/**
 * Best similarity between a query and any of a media's titles. Halves of
 * "Main: Subtitle" titles are compared too ("Demon Slayer: Kimetsu no Yaiba"
 * vs "Demon Slayer"), capped below an exact match so they need confirmation.
 */
export function bestTitleScore(query, media) {
  let best = 0;
  const titles = mediaTitles(media);
  for (const title of titles) best = Math.max(best, similarity(query, title));
  const parts = (t) => t.split(PART_SPLIT).filter((p) => p.length >= 3);
  for (const qp of [query, ...parts(query)]) {
    for (const title of titles) {
      for (const tp of [title, ...parts(title)]) {
        if (qp === query && tp === title) continue;
        best = Math.max(best, Math.min(PARTIAL_MATCH_CAP, similarity(qp, tp)));
      }
    }
  }
  return best;
}
