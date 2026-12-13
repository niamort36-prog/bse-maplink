// Refait le guide PDF (D82) : Edge imprime guide.html, le PDF va dans web/public/guide/.
// Usage : npm run guide (depuis la racine). Edge ou Chrome doit être installé.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', '..', 'web', 'public', 'guide', 'BSE-MapLink-guide.pdf');
const browsers = [
  process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const browser = browsers.find((b) => existsSync(b));
if (!browser) throw new Error('Edge ou Chrome introuvable (variable BROWSER pour en indiquer un).');
mkdirSync(dirname(out), { recursive: true });
const res = spawnSync(browser, [
  '--headless=new', '--disable-gpu', '--no-pdf-header-footer', '--allow-file-access-from-files',
  '--virtual-time-budget=8000', `--print-to-pdf=${out}`, pathToFileURL(join(here, 'guide.html')).href,
], { stdio: 'inherit' });
if (res.status !== 0) throw new Error(`Impression échouée (${res.status})`);
console.log(`Guide écrit : ${out} (${Math.round(statSync(out).size / 1024)} Ko)`);
