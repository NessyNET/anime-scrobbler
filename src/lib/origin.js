// Turn a server address typed by the user into a host-permission match
// pattern for that one host. Match patterns cannot carry a port, so the
// pattern covers every port on the host.

export function originPattern(input) {
  let text = String(input ?? '').trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname || url.hostname.includes('*')) return null;
  return `${url.protocol}//${url.hostname}/*`;
}
