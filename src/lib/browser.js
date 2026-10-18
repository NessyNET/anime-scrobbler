// Cross-browser extension API handle. Firefox exposes `browser`, Chromium
// exposes `chrome`; both return promises in MV3.
export const ext = globalThis.browser ?? globalThis.chrome;
