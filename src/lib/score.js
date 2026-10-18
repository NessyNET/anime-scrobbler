// AniList score formats. Scores are sent and received in the viewer's own
// format; 0 means "no score".

export const SCORE_FORMATS = {
  POINT_100: { kind: 'number', max: 100, step: 1, label: '/100' },
  POINT_10_DECIMAL: { kind: 'number', max: 10, step: 0.1, label: '/10' },
  POINT_10: { kind: 'number', max: 10, step: 1, label: '/10' },
  POINT_5: { kind: 'stars', max: 5, step: 1 },
  POINT_3: { kind: 'smileys', max: 3, step: 1 },
};

export function scoreFormat(name) {
  return SCORE_FORMATS[name] ?? SCORE_FORMATS.POINT_10_DECIMAL;
}

/** Clamp and round a score to the format's range and step; null if invalid. */
export function normalizeScore(formatName, value) {
  const f = scoreFormat(formatName);
  const n = Number(value);
  if (value === '' || value == null || !Number.isFinite(n) || n < 0 || n > f.max) return null;
  const rounded = Math.round(n / f.step) * f.step;
  return Number(rounded.toFixed(f.step < 1 ? 1 : 0));
}
