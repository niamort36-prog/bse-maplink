// Refait le manuel PDF (D82) : Edge (ou Chrome) sans fenêtre imprime guide.html par le protocole
// DevTools, pour avoir un en-tête et un pied de page sombres avec le numéro de page, des signets
// et des liens internes. Le PDF va dans web/public/guide/.
// Usage : npm run guide (depuis la racine). Edge ou Chrome doit être installé.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

const port = 9400 + Math.floor(Math.random() * 400);
const profile = mkdtempSync(join(tmpdir(), 'bse-guide-'));
const proc = spawn(browser, ['--headless=new', '--disable-gpu', '--allow-file-access-from-files', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try {
      target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
    } catch {}
    if (!target) await sleep(250);
  }
  if (!target) throw new Error('Le navigateur ne répond pas.');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let n = 0;
  const waiting = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)(m);
      waiting.delete(m.id);
    }
  };
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = ++n;
      waiting.set(id, (m) => (m.error ? rej(new Error(`${method} : ${m.error.message}`)) : res(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;

  await send('Page.enable');
  await send('Page.navigate', { url: pathToFileURL(join(here, 'guide.html')).href });
  for (let i = 0; i < 80 && (await evaluate('document.readyState')) !== 'complete'; i++) await sleep(250);
  await evaluate('document.fonts.ready.then(() => true)');
  await evaluate('Promise.all([...document.images].map((i) => i.complete ? 1 : new Promise((r) => { i.onload = i.onerror = r; })))');

  // En-tête et pied sombres, dans la marge : liseré or, titre, numéro de page.
  // Chrome pose les modèles en retrait du bord de la feuille : le bandeau est décalé pour couvrir toute
  // la marge, sinon il reste une bande blanche au bord.
  // Mesuré : le modèle d'en-tête commence à 5,3 mm du haut, celui du pied à 1 mm au-dessus de la marge basse.
  // En-tête : remonté de 6 mm, 15 mm de haut (de -0,7 à 14,3 mm). Pied : 22 mm, marge basse négative pour qu'il descende jusqu'au bord.
  const band = (inner, h, top) => `<div style="width:100%;height:${top ? 15 : h + 6}mm;${top ? 'margin-top:-6mm' : 'margin-bottom:-6mm'};background:#0a0f0f;-webkit-print-color-adjust:exact;position:relative;font-family:'JetBrains Mono',monospace;font-size:7pt;color:#9a9f9f;">
    <div style="position:absolute;left:0;top:0;bottom:0;width:2.2mm;background:#c9a23a;"></div>${inner}</div>`;
  const headerTemplate = band('', 14, true);
  const footerTemplate = band(`<div style="position:absolute;left:17mm;right:15mm;top:5mm;border-top:0.3mm solid #2a3333;padding-top:2mm;display:flex;justify-content:space-between;">
    <span><span style="color:#c9a23a">BSE MapLink</span> · Manuel d'utilisation</span><span class="pageNumber"></span></div>`, 16, false);
  const { data } = await send('Page.printToPDF', {
    paperWidth: 8.2677,
    paperHeight: 11.6929,
    marginTop: 14 / 25.4,
    marginBottom: 16 / 25.4,
    marginLeft: 0,
    marginRight: 0,
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate,
    footerTemplate,
    preferCSSPageSize: false,
    generateDocumentOutline: true,
    generateTaggedPDF: true,
  });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, Buffer.from(data, 'base64'));
  console.log(`Manuel écrit : ${out} (${Math.round(Buffer.from(data, 'base64').length / 1024)} Ko)`);
  ws.close();
} finally {
  // Sous Windows, Edge se relance dans un autre processus : tuer celui qu'on a lancé laisse vivre le
  // navigateur et ses enfants. On arrête tous ceux qui portent notre profil temporaire.
  if (process.platform === 'win32') {
    try {
      const filter = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${profile}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
      execFileSync('powershell', ['-NoProfile', '-Command', filter], { stdio: 'ignore' });
    } catch {}
  }
  proc.kill();
  await sleep(300);
  // Le navigateur peut garder un fichier du profil ouvert quelques instants (Windows) :
  // on réessaie, et un profil temporaire laissé derrière n'empêche pas le manuel d'être écrit.
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {
    console.warn(`Profil temporaire non effacé (encore ouvert) : ${profile}`);
  }
}
