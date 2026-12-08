// Puts the web app into www/ for the Android app (Capacitor copies www/ into the APK).
// The file list is the service worker's SHELL (sw.js): one list of the app's files, used by both.
// Plus the guide's pictures, so the guide works offline in the app too.
import { readFileSync, rmSync, mkdirSync, cpSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(root, 'www');
const sw = readFileSync(join(root, 'sw.js'), 'utf8');
const shell = sw.match(/const SHELL = \[([\s\S]*?)\];/);
if (!shell) throw new Error('SHELL not found in sw.js');
const files = [...shell[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((f) => f !== './');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const missing = [];
for (const f of [...files, 'guide']) {
  const from = join(root, f);
  if (!existsSync(from)) { missing.push(f); continue; }
  mkdirSync(dirname(join(out, f)), { recursive: true });
  cpSync(from, join(out, f), { recursive: true });
}
if (missing.length) { console.error(`Missing: ${missing.join(', ')}`); process.exit(1); }
console.log(`www/: ${files.length} files + guide/`);
