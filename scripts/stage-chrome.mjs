// Stages a Chrome-compatible copy of the extension in dist/chrome:
// copies manifest.json + src/ and strips the Firefox-only manifest keys.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist', 'chrome');

const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
delete manifest.browser_specific_settings;
delete manifest.background.scripts; // Chrome MV3 only accepts service_worker

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(path.join(root, 'src'), path.join(out, 'src'), { recursive: true });
await writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Staged Chrome build in ${path.relative(root, out)}`);
