// Refait les écrans des démos de l'accueil (D110) : crée une partie fictive sous un compte provisoire,
// photographie les vrais écrans au format téléphone, note la place de chaque bouton, puis efface tout.
// Usage : API (:3000) et front (:5173) lancés, puis `npm run demo:shots`. Edge ou Chrome requis.
// Écrit web/public/demo/*.webp et web/src/demo/shots.json.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';

const API = 'http://localhost:3000';
const SITE = 'http://localhost:5173';
const root = fileURLToPath(new URL('..', import.meta.url));
const outDir = join(root, 'public', 'demo');
let [W, H] = [412, 800];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, url, token, body) {
  const res = await fetch(`${API}/api/v1${url}`, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

// ---------------------------------------------------------------- navigateur (protocole DevTools)
const exe = [
  process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((b) => b && existsSync(b));
if (!exe) throw new Error('Edge ou Chrome introuvable (variable BROWSER pour en indiquer un).');
const profileDir = mkdtempSync(join(tmpdir(), 'bse-demo-'));
const port = 9400 + Math.floor(Math.random() * 400);
// Fenêtre réelle hors de l'écran : sans fenêtre, MapLibre ne dessine pas toujours.
const browserProc = spawn(exe, [
  '--window-position=-2400,0', '--window-size=500,900', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding', `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, '--no-first-run', 'about:blank',
]);

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  let n = 0;
  const waiting = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  };
  return (method, params = {}) =>
    new Promise((res, rej) => {
      waiting.set(++n, (m) => (m.error ? rej(new Error(`${method} : ${m.error.message}`)) : res(m.result)));
      ws.send(JSON.stringify({ id: n, method, params }));
    });
}

/*
 * Désigner un élément : « =Texte » (bouton, lien, onglet… dont l'aria-label ou le texte est ou commence par Texte),
 * « ~Libellé » (le champ qui porte ce libellé), sinon un sélecteur CSS. Le dernier trouvé gagne avec « =$Texte ».
 */
const FIND = `(q) => {
  const seen = (e) => e.getClientRects().length > 0;
  const norm = (s) => s.replace(/[^\\p{L}\\p{N}'’…+/−×▶ ]/gu, ' ').replace(/\\s+/g, ' ').trim();
  if (q[0] === '=') {
    const want = norm(q.slice(1));
    const all = [...document.querySelectorAll('button,a,[role=tab],summary,label,h1,h2,h3,h4')].filter(seen);
    const names = (e) => [norm(e.getAttribute('aria-label') ?? ''), norm(e.textContent), e.title];
    return all.find((e) => names(e).includes(want)) ?? all.find((e) => names(e).some((x) => x.startsWith(want))) ?? null;
  }
  if (q[0] === '~') {
    const l = [...document.querySelectorAll('label,legend,.field-label')].filter(seen).find((e) => norm(e.textContent).startsWith(norm(q.slice(1))));
    return l?.closest('.field,.field-inline,fieldset') ?? l ?? null;
  }
  return [...document.querySelectorAll(q)].find(seen) ?? null;
}`;

const missing = [];
let send;
const t0 = Date.now();
const js = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const tap = async (q, wait = 450) => {
  if (!(await js(`(() => { const e = (${FIND})(${JSON.stringify(q)}); e?.click(); return !!e; })()`))) missing.push(`tap ${q}`);
  await sleep(wait);
};
/** Remplit un champ comme le ferait un doigt (React écoute l'événement input / change). */
const fill = async (css, value) => {
  const ok = await js(`(() => { const e = document.querySelector(${JSON.stringify(css)}); if (!e) return false;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, ${JSON.stringify(value)});
    e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; })()`);
  if (!ok) missing.push(`fill ${css}`);
  await sleep(200);
};
/** Attend qu'une condition de la page soit vraie, au plus `max` ms : pas de pause fixe. */
const until = async (expr, max = 8000) => {
  for (const end = Date.now() + max; Date.now() < end; ) {
    if (await js(expr).catch(() => false)) return;
    await sleep(100);
  }
};
const go = async (path) => {
  await send('Page.navigate', { url: 'about:blank' });
  await until(`location.href === 'about:blank'`);
  await send('Page.navigate', { url: SITE + path });
  await until(`document.readyState === 'complete' && document.querySelector('#root > *') && !document.body.innerText.includes('Chargement')`);
  await sleep(500);
};
/** Ouvre l'app avec la session donnée : { player: { token, profile } } ou { session: { token, account } }. */
const as = async (who) => {
  await go('/');
  const settings = { language: 'fr', apiUrl: '', basemap: 'ign-ortho', nightMode: false, mapMessages: false, keepAwake: false, economy: false, economyAuto: false, coordFormat: 'mgrs', mgrsGrid: false, compass: false, terrain3d: false };
  await js(`localStorage.clear(); localStorage.setItem('bse.settings', ${JSON.stringify(JSON.stringify({ state: settings, version: 0 }))});`);
  if (who?.player) await js(`localStorage.setItem('bse.player', ${JSON.stringify(JSON.stringify({ state: { ...who.player, endedReason: null }, version: 0 }))})`);
  if (who?.session) await js(`localStorage.setItem('bse.session', ${JSON.stringify(JSON.stringify({ state: who.session, version: 0 }))})`);
};
const C = [1.233, 43.634];
const off = (dx, dy) => [C[0] + dx / 80_000, C[1] + dy / 111_000]; // mètres → degrés
const ll = (dx, dy) => ({ lon: off(dx, dy)[0], lat: off(dx, dy)[1] });
const look = async (at, zoom) => {
  await until('!!window.__bseMap');
  await js(`window.__bseMap.jumpTo({ center: ${JSON.stringify(at)}, zoom: ${zoom}, bearing: 0, pitch: 0 }), 0`);
  await sleep(600);
  await until('window.__bseMap.loaded() && window.__bseMap.areTilesLoaded()', 10_000);
  await sleep(1200); // fondu des tuiles, symboles
};
const press = async (type, at, wait = 500) => {
  await js(`(() => { const m = window.__bseMap, ll = ${JSON.stringify(at)}; m.fire('${type}', { lngLat: { lng: ll[0], lat: ll[1] }, point: m.project(ll), originalEvent: new MouseEvent('${type}'), preventDefault() {} }); })()`);
  await sleep(wait);
};

/** Téléphone debout ou couché (écrans « …-wide », montrés en large par la démo). */
const hold = async (wide) => {
  [W, H] = wide ? [800, 412] : [412, 800];
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1.5, mobile: true, screenOrientation: wide ? { type: 'landscapePrimary', angle: 90 } : { type: 'portraitPrimary', angle: 0 } });
  await sleep(500);
};

/** Amène un élément en haut de sa fenêtre (la page, elle, défile par le `top` de `shot`). */
const bring = async (q) => {
  await js(`void (${FIND})(${JSON.stringify(q)})?.scrollIntoView({ block: 'start' })`);
  await sleep(200);
};

const shots = {};
/** Photographie l'écran et note la place de chaque élément cité, en % de l'image ; `top` : élément amené en haut. */
const shot = async (name, targets = {}, top = null) => {
  await js(`(() => { const e = ${top ? `(${FIND})(${JSON.stringify(top)})` : 'null'}; if (e) window.scrollTo(0, e.getBoundingClientRect().top + scrollY - (document.querySelector('.console-nav') ? 66 : 12)); document.activeElement?.blur?.(); window.__bseMap?.triggerRepaint(); })()`);
  await sleep(350);
  const rects = {};
  for (const [id, q] of Object.entries(targets)) {
    const r = await js(`(() => { const e = (${FIND})(${JSON.stringify(q)}); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })()`);
    if (!r) { missing.push(`${name}.${id} : « ${q} » introuvable`); continue; }
    const [l, t, rr, b] = [Math.max(0, r[0] - 3), Math.max(0, r[1] - 3), Math.min(W, r[2] + 3), Math.min(H, r[3] + 3)];
    if (b - t < 12 || rr - l < 12) { missing.push(`${name}.${id} : « ${q} » hors de l'écran (${r.map(Math.round)})`); continue; }
    rects[id] = [l / W, t / H, (rr - l) / W, (b - t) / H].map((v) => Math.round(v * 1000) / 10);
  }
  const { data } = await send('Page.captureScreenshot', { format: 'webp', quality: 72 });
  writeFileSync(join(outDir, `${name}.webp`), Buffer.from(data, 'base64'));
  shots[name] = rects;
  console.log(`${Math.round((Date.now() - t0) / 1000)} s`, name, Object.keys(rects).length);
};

// ---------------------------------------------------------------- scénario
const password = randomBytes(18).toString('base64url');
const sockets = [];
let O = null;
try {
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    target = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null);
    if (!target) await sleep(500);
  }
  const browser = await connect((await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl);
  await browser('Browser.grantPermissions', { origin: SITE, permissions: ['geolocation', 'notifications'] });
  send = await connect(target.webSocketDebuggerUrl);
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1.5, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setGeolocationOverride', { latitude: C[1], longitude: C[0], accuracy: 5 });
  rmSync(outDir, { recursive: true, force: true, maxRetries: 10 });
  mkdirSync(outDir, { recursive: true });

  const orga = await call('POST', '/auth/register', null, { email: `demo-${Date.now()}@exemple.test`, password, displayName: 'Orga' });
  O = orga.token;
  const session = { session: { token: orga.token, account: orga.account } };

  // Accueil, sans partie
  await as(null);
  await go('/');
  await shot('home', { orga: '.home-menu a[href$="/console"]', join: '.home-menu a[href$="/join"]', map: '.home-menu a[href$="/app"]', games: '.home-menu a[href$="/games"]', sandbox: '.home-menu a[href$="/sandbox"]', settings: '=Réglages', demo: '.home-foot a[href$="/demo"]', social: '.social-links' });
  await go('/console/login');
  await shot('login', { email: '~E-mail', submit: '=Se connecter', register: '=Pas encore de compte' });

  // Carte ouverte
  await go('/app');
  await look(C, 15.4);
  await shot('map', { invite: '=Inviter des amis', layers: '=Fond de carte', follow: '=Me suivre', north: '=Nord en haut', night: '=Mode nuit', settings: '=Réglages', coords: '.map-hud', back: '=Retour' });
  await tap('=Fond de carte');
  await shot('map-layers', { basemaps: '=Satellite', compass: '=Boussole', grid: '=Grille MGRS', terrain: '=Relief 3D', offline: '=Carte hors ligne' });
  await tap('=Carte hors ligne');
  await shot('map-offline', { area: '[role=radiogroup]', detail: '~Détail', download: '=Télécharger' });
  await tap('=Fermer');
  await tap('=Inviter des amis');
  await fill('#quick-nick', 'Romain');
  await fill('#quick-callsign', 'Viper');
  await fill('#quick-name', 'Sortie du dimanche');
  await shot('quick', { nick: '~Pseudo', name: '~Nom du groupe', create: '=Créer et inviter' });
  await go('/sandbox');
  await fill('#quick-nick', 'Romain');
  await fill('#quick-name', 'Plan de dimanche');
  await shot('sandbox-home', { name: '~Nom du plan', create: '=Ouvrir le sandbox' });

  // Orga : créer la partie
  await as(session);
  await go('/console');
  await fill('#game-name', 'Opération Chêne Noir');
  await shot('console', { games: '=Mes parties', name: '~Nom de la partie', create: '=Créer' });
  const g = await call('POST', '/games', O, { name: 'Opération Chêne Noir' });
  const G = `/games/${g.id}`;
  const ring = [off(-700, -500), off(700, -500), off(700, 500), off(-700, 500), off(-700, -500)];
  await call('PATCH', G, O, { bounds: { type: 'Polygon', coordinates: [ring] }, quickMessages: ['En position', 'Contact', 'Besoin de renfort', 'RAS'] });
  await go(`/console${G}`);
  await look(C, 13.6);
  await shot('general', { tabs: '.console-nav', prep: '.prep' });
  await shot('general-dates', { dates: '~Début' }, '=La partie');
  await shot('general-bounds', { map: '.tactical-map-layer, .maplibregl-map', use: '=Utiliser la vue actuelle' }, '=Emprise du terrain');
  await shot('general-status', { open: '.status-steps button' }, '.console-head');

  const blue = await call('POST', `${G}/teams`, O, { name: 'Bleus', color: '#2255ff' });
  const red = await call('POST', `${G}/teams`, O, { name: 'Rouges', color: '#ff2222' });
  await call('POST', `${G}/status`, O, { status: 'open' });
  const unit = (teamId, body) => call('POST', `${G}/units`, O, { teamId, ...body });
  const lynx = await unit(blue.id, { kind: 'section', name: 'Section Lynx', radioFrequency: '446.006' });
  const alpha = await unit(blue.id, { parentId: lynx.id, kind: 'squad', name: 'Alpha', radioFrequency: '446.031', color: '#2E9BFF' });
  const bravo = await unit(blue.id, { parentId: lynx.id, kind: 'squad', name: 'Bravo', radioFrequency: '446.056', color: '#29C46A' });
  await go(`/console${G}#teams`);
  await fill('#t-name', 'Verts');
  await shot('teams', { list: '.rows', name: '~Nom de l\'équipe', color: '~Couleur', add: '=Ajouter l\'équipe' }, '=Équipes');

  // Joueurs
  const playerJoin = async (teamId, unitId, level, nickname, callsign, individualRole, pos, status) => {
    const inv = await call('POST', `${G}/invites`, O, teamId ? { teamId, unitId, level } : { marshal: true, level });
    const r = await call('POST', `/invites/${inv.token}/accept`, null, { nickname, callsign, individualRole });
    await call('POST', `/invites/${inv.id}/revoke`, O);
    return { token: r.token, id: r.profile.membershipId, callsign, pos: off(...pos), status };
  };
  const p = {};
  for (const [key, ...args] of [
    ['commander', blue.id, null, 2, 'Marc', 'Orion', 'leader', [60, -110]],
    ['captain', blue.id, lynx.id, 3, 'Théo', 'Falcon', 'radio', [100, -60]],
    ['leader', blue.id, alpha.id, 4, 'Romain', 'Viper', 'leader', [-60, 10]],
    ['soldier', blue.id, alpha.id, 5, 'Lucas', 'Hawk', 'rifleman', [0, 0]],
    ['medic', blue.id, alpha.id, 5, 'Emma', 'Doc', 'medic', [-30, -60]],
    ['mg', blue.id, alpha.id, 5, 'Hugo', 'Tank', 'mg', [-110, 60], 'hit'],
    ['leader2', blue.id, bravo.id, 4, 'Nathan', 'Ghost', 'leader', [120, 150]],
    ['sniper', blue.id, bravo.id, 5, 'Chloé', 'Raven', 'sniper', [180, 200]],
    ['engineer', blue.id, bravo.id, 5, 'Inès', 'Spark', 'engineer', [70, 210]],
    ['red1', red.id, null, 5, 'Max', 'Wolf', 'rifleman', [170, -230]],
    ['red2', red.id, null, 5, 'Sarah', 'Cobra', 'rifleman', [110, -260]],
    ['marshal', null, null, 5, 'Alex', 'Zebra', 'rifleman', [0, 120]],
  ]) p[key] = await playerJoin(...args);
  for (const [u, k] of [[alpha, 'leader'], [bravo, 'leader2']]) await call('PATCH', `${G}/units/${u.id}`, O, { leaderMembershipId: p[k].id });

  await go(`/console${G}#units`);
  await shot('orbat', { unit: '.orbat-unit-head', grip: '.orbat-unit-head + * .orbat-grip', add: '.orbat-add' }, '.orbat-team');
  await tap('.orbat-children .orbat-children .orbat-member:last-child .link-button');
  await shot('orbat-place', { list: '.orbat-member select' }, '.orbat-team');
  await go(`/console${G}#units`);
  await tap('.orbat-children .orbat-children .orbat-unit-name');
  await shot('orbat-unit', { name: '~Nom de l\'unité', radio: '~Fréquence radio', leader: '~Chef', symbol: '.orbat-unit-form .choice-row', save: '=Enregistrer' }, '.orbat-unit-form');
  await go(`/console${G}#units`);
  await js(`[...document.querySelectorAll('.orbat-add')].at(-1).click()`);
  await sleep(300);
  await fill('.orbat-form input', 'Section Loup');
  await fill('.orbat-form select', 'section');
  await shot('orbat-new', { form: '.orbat-form', kind: '.orbat-form select', create: '=Créer' }, '.orbat-team:last-of-type');
  await go(`/console${G}#invites`);
  const inv = await call('POST', `${G}/invites`, O, { teamId: blue.id, unitId: alpha.id, level: 5, maxUses: 8 });
  await call('POST', `${G}/invites`, O, { teamId: red.id, level: 2, maxUses: 1 });
  await go(`/console${G}#invites`);
  await shot('invites', { level: '~Grade', team: '~Équipe', unit: '~Unité', limits: '~Utilisations max', create: '=Générer le QR' }, '=Nouvelle invitation');
  await shot('invites-list', { print: '=Imprimer la planche', show: '=Afficher', copy: '=Copier le lien', revoke: '=Révoquer' }, '=Invitations QR');
  await tap('=Afficher');
  await shot('invite-qr', { qr: '.qr-fullscreen svg, .qr-fullscreen canvas, .qr-fullscreen img' });

  // Rejoindre
  await as(null);
  await go('/join');
  await shot('join', { scan: '=Scanner le QR', link: '~…ou collez', open: '=Ouvrir' });
  await go(`/join/${inv.token}`);
  await fill('#nickname', 'Lucas');
  await fill('#callsign', 'Hawk');
  await shot('join-form', { where: '.rows', nick: '~Pseudo', callsign: '~Indicatif radio', role: '~Rôle', submit: '=Rejoindre la partie' });

  // La partie commence : zones, objets, perks, messages, mission, ordre
  await call('POST', `${G}/status`, O, { status: 'running' });
  for (const s of Object.values(p)) {
    const sock = io(API, { path: '/realtime', auth: { token: s.token }, transports: ['websocket'] });
    sock.on('connect', () => {
      sock.emit('position', { lon: s.pos[0], lat: s.pos[1], accuracy: 5, heading: null, speed: null });
      if (s.status) sock.emit('status', { status: s.status });
    });
    sockets.push(sock);
  }
  const beat = setInterval(() => {
    Object.values(p).forEach((s, i) => sockets[i]?.connected && sockets[i].emit('position', { lon: s.pos[0] + (Math.random() - 0.5) * 2e-5, lat: s.pos[1], accuracy: 5, heading: null, speed: null }));
  }, 10_000);
  beat.unref();
  await sleep(2000);
  const poly = (...pts) => ({ type: 'Polygon', coordinates: [[...pts, pts[0]].map((q) => off(...q))] });
  const zone = (body) => call('POST', `${G}/zones`, O, body);
  await zone({ name: 'Zone de jeu', shape: 'polygon', type: 'playArea', geometry: poly([-600, -420], [650, -420], [650, 430], [-600, 430]) });
  await zone({ name: 'Respawn Bleu', shape: 'circle', type: 'respawn', geometry: { type: 'Point', coordinates: off(-200, -120) }, style: { radius: 35 } });
  await zone({ name: 'Ferme', shape: 'rectangle', type: 'objective', geometry: poly([80, -300], [220, -300], [220, -190], [80, -190]), triggers: [{ id: randomUUID(), on: 'enter', message: '{joueur} ({equipe}) entre dans {zone} à {heure}' }] });
  const obj = (who, body) => call('POST', `${G}/objects`, p[who].token, { id: randomUUID(), shareScope: 'team', ...body });
  await obj('commander', { kind: 'arrow', geometry: { type: 'LineString', coordinates: [off(-20, -20), off(50, -120), off(110, -180)] }, style: { color: '#2E9BFF', width: 5, arrowStyle: 'axis' }, label: 'Axe Alpha' });
  for (const team of [blue, red]) for (const perkId of ['drone', 'jammer']) await call('PUT', `${G}/teams/${team.id}/perks/${perkId}`, O, { uses: 2, allowedLevels: [2, 3, 4], cooldownSec: 300, params: perkId === 'drone' ? { arrivalSec: 0, refreshSec: 5 } : {} });
  const flag = (body) => call('POST', `${G}/flags`, O, body);
  const moulin = await flag({ name: 'Moulin', position: off(-150, 140), ownerTeamId: blue.id });
  const tag = await call('POST', `${G}/flag-tags`, O, { name: 'QR 1' });
  await flag({ name: 'Ferme', tagId: tag.id, position: off(150, -245), ownerTeamId: red.id, prerequisites: { flagIds: [moulin.id], mode: 'all', byTeam: {} } });
  await call('PATCH', G, O, { modes: ['flags'] });
  const say = (who, body, channel = 'team') => call('POST', `${G}/messages`, p[who].token, { id: randomUUID(), channel, body, position: null });
  await say('commander', 'Section Lynx en place. Alpha progresse par le chemin.');
  await say('sniper', 'Contact, deux ennemis vers la ferme.');
  await say('leader2', 'Bravo en appui, on fixe.');
  await say('commander', 'Alpha, prenez la ferme à mon signal.', 'command');
  await say('captain', 'Bien reçu, Alpha et Bravo sont prêts.', 'command');
  const mission = await call('POST', `${G}/missions`, O, { title: 'Prendre la ferme', description: 'Tenir la ferme jusqu\'à 15 h.', objectives: ['Approcher par le nord', 'Capturer le drapeau'], position: off(150, -245) });
  await call('POST', `${G}/missions/${mission.id}/assign`, O, { target: 'team', teamId: blue.id });

  const player = async (key) => {
    const token = p[key].token;
    await as({ player: { token, profile: await call('GET', '/me', token) } });
    await send('Emulation.setGeolocationOverride', { latitude: p[key].pos[1], longitude: p[key].pos[0], accuracy: 5 });
    await go('/app');
    await look(off(10, -30), 16);
  };
  const BUTTONS = { menu: '=Menu', chat: '=Ouvrir les messages', layers: '=Fond de carte', follow: '=Me suivre', night: '=Mode nuit' };

  // Soldat
  await player('soldier');
  await shot('soldier', { ...BUTTONS, column: '.map-controls', hud: '.map-hud', status: '.status-picker' });
  await hold(true);
  await look(off(20, -40), 15.9);
  // Ce que l'ordinateur n'a pas : une boussole et un réseau de téléphone.
  await js(`(() => {
    Object.defineProperty(navigator, 'connection', { configurable: true, value: Object.assign(new EventTarget(), { type: 'wifi' }) });
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: 45, beta: 0, gamma: 0, absolute: true }));
  })()`);
  await shot('soldier-wide', { strip: '.status-strip', lamps: '.strip-end' });
  await hold(false);
  await tap('=Réglages', 700);
  await shot('settings', { groups: '.player-panel' });
  await tap('=Bandeau du haut', 500);
  await bring('.settings-group[open]');
  await shot('settings-strip', { choice: '.settings-group[open]' });
  await tap('=Fermer');
  await tap('.status-current');
  await shot('soldier-status', { menu: '.status-menu', hit: '.status-menu .status-hit', medic: '.status-menu .status-medic', out: '.status-menu .status-out' });
  await tap('.status-current');
  await press('contextmenu', off(20, -10));
  await shot('wheel', { markers: '=Marqueurs', lines: '=Traits', zones: '=Zones', measure: '=Mesure', photo: '=Photo', enemy: '=Ennemi', route: '=Cheminement', sight: '=Ligne de vue' });
  await tap('=Marqueurs');
  await shot('marker-wheel', { units: '=Unités', bases: '=Bases' });
  await tap('=Unités');
  await shot('markers', { tabs: '.icon-tabs', panel: '.icon-picker' });
  await tap('=Fermer');
  await player('soldier');
  await tap('=Ouvrir les messages', 700);
  await shot('chat', { channels: '.chat-tabs', mission: '.mission-pins', list: '.chat-list', composer: '.chat-composer' });
  await tap('=Fermer');
  await tap('=Menu');
  await shot('soldier-menu', { profile: '.player-panel .rows', orbat: '=ORBAT de l\'équipe', leave: '=Quitter la partie' });
  await tap('=Quitter la partie');
  await shot('leave', { home: '=Aller à l\'accueil', leave: '.player-panel .btn-danger' });

  // Soldat : outils de la carte, drapeau
  const pick = async (item) => {
    await player('soldier');
    await press('contextmenu', off(-60, -40));
    await tap(item);
  };
  await pick('=Mesure');
  await press('click', off(20, -110));
  await press('click', off(110, -180));
  await tap('=Profil', 2500);
  await shot('measure', { list: '.measure-list', me: '=Depuis moi', profile: '.profile-box' });
  await pick('=Cheminement');
  await press('click', off(-20, -90));
  await press('click', off(80, -140));
  await shot('route', { hint: '.measure-panel .hint', go: '=Partir', radius: '.measure-panel .field-row' });
  await tap('=Partir', 900);
  await shot('route-go', { guide: '.route-guide', skip: '=Point suivant' });
  await tap('=Terminer le cheminement');
  await pick('=Ligne de vue');
  await until(`/% visible/.test(document.querySelector('.sight-panel')?.innerText ?? '')`, 15_000);
  await sleep(800);
  await shot('sight', { panel: '.sight-panel', legend: '.sight-legend' });
  await player('soldier');
  await press('click', p.medic.pos);
  await shot('ally-wheel', { distance: '=Distance', details: '=Détails', sight: '=Ligne de vue' });
  await tap('=Distance', 900);
  await shot('track', { chip: '.bloodhound' });
  await player('soldier');
  await look(off(100, -200), 16);
  await press('click', off(150, -245));
  await shot('flag-panel', { state: '.player-panel p', capture: '=Capturer' });

  // Chef de groupe
  await call('POST', `${G}/orders`, p.commander.token, { id: randomUUID(), unitId: alpha.id, body: 'Alpha : avancez par le chemin et prenez la ferme.', position: ll(150, -245) });
  await player('leader');
  await shot('order-alert', { alert: '.order-alert', ack: '=Bien reçu' });
  await tap('=Bien reçu');
  await tap('=Ouvrir les messages', 700);
  await tap('=Escouade');
  await fill('.player-panel input.grow', 'Appui sur la lisière, puis bond par binômes.');
  await shot('orders', { channel: '=Escouade', text: '.chat-input-row', give: '.chat-order-btn' });
  await tap('=Fermer');
  await tap('=Menu');
  await shot('leader-menu', { invite: '=Inviter', orbat: '=ORBAT de l\'équipe', sandbox: '=Sandbox' });
  await tap('=Inviter', 700);
  await shot('leader-invite', { level: '~Grade', unit: '~Unité', create: '=Générer le QR' });
  await player('leader');
  await tap('=Menu');
  await tap('=ORBAT de l\'équipe', 700);
  const mine = `[data-drop="${alpha.id}"]`;
  await shot('team-orbat', { unit: '.orbat-unit-head', mine: `${mine} > .orbat-unit-head`, members: `${mine} > .orbat-members`, add: `${mine} > .orbat-add` });
  await tap(`${mine} > .orbat-add`);
  await fill('.orbat-form input', 'Binôme appui');
  await bring(mine);
  await shot('leader-new', { form: '.orbat-form', create: '=Créer' });
  await player('leader');
  await tap('=Menu');
  await tap('=ORBAT de l\'équipe', 700);
  await tap(`${mine} .orbat-unit-name`);
  await bring(mine);
  await shot('leader-unit', { radio: '~Fréquence radio', symbol: '.orbat-unit-form .choice-row', save: '=Enregistrer' });

  // Chef de groupe : ses hommes, formations et secteurs
  await player('leader');
  await press('click', p.medic.pos);
  await tap('=Détails', 700);
  await shot('member-card', { role: '#member-role', state: '.player-panel .rows' });
  await player('leader');
  await press('click', p.leader.pos);
  await shot('self-wheel', { formation: '=Formation', sector: '=Secteur' });
  await tap('=Formation');
  await shot('formation-wheel', { wedge: '=V inversé', column: '=En colonne' });
  await tap('=V inversé');
  await shot('spacing-wheel', { ten: '=10 m' });
  await tap('=10 m', 1500);
  await look(off(-60, 0), 17.6);
  await shot('stance', { bar: '.stance-bar', turn: '.stance-bar [aria-label*="droite"]', quit: '.stance-bar .btn-primary' });
  await press('click', p.leader.pos);
  await tap('=Secteur');
  await tap('=10 m', 1500);
  await shot('sector', { bar: '.stance-bar' });
  await player('soldier');
  await tap('=Bien reçu');
  await look(off(-40, -5), 17.6);
  await call('PUT', `${G}/stance`, p.leader.token, { kind: 'formation', shape: 'wedge', spacing: 10 });
  await sleep(1200);
  await shot('placed', { alert: '.zone-alert', chip: '.stance-chip' });
  await call('DELETE', `${G}/stance`, p.leader.token);

  // Chef de groupe : sa mission
  const lead = await call('POST', `${G}/missions`, O, { title: 'Tenir le pont', description: 'Interdire le passage jusqu\'à nouvel ordre.', objectives: ['Reconnaître les abords', 'Tenir la position'], position: off(-20, -90) });
  await call('POST', `${G}/missions/${lead.id}/assign`, O, { target: 'unit', teamId: blue.id, unitId: alpha.id });
  await player('leader');
  await tap('=Ouvrir les messages', 700);
  await tap('=Escouade', 500); // une mission d'unité s'épingle dans la discussion de l'escouade
  const card = await js(`[...document.querySelectorAll('.mission-card')].findIndex((c) => c.innerText.includes('Tenir le pont')) + 1`);
  const mission2 = `.mission-card:nth-child(${card})`;
  await bring(mission2);
  await shot('mission-new', { card: mission2, ack: `${mission2} .mission-ack` });
  await tap(`${mission2} .mission-ack`, 900);
  await tap(`${mission2} .mission-head`);
  await bring(mission2);
  await shot('mission-phase', { done: '=Phase faite' });
  await bring(`${mission2} .mission-body > .link-button`);
  await shot('mission-place', { map: `${mission2} .mission-body > .link-button` });
  await tap('=Compte rendu à l\'orga');
  await fill('.mission-report textarea', 'Pont tenu, aucun contact.');
  await bring('.mission-report');
  await shot('mission-report', { form: '.mission-report', send: '=Envoyer le compte rendu' });

  // Commandant : son ORBAT
  const cmdOrbat = async () => {
    await player('commander');
    await tap('=Menu');
    await tap('=ORBAT de l\'équipe', 700);
  };
  const lynxCard = `[data-drop="${lynx.id}"]`;
  await cmdOrbat();
  await shot('cmd-orbat', { grip: `${mine} .orbat-members .orbat-grip`, unit: `${lynxCard} > .orbat-unit-head` });
  await tap(`${mine} .orbat-member:last-child .link-button`);
  await shot('cmd-place', { list: '.orbat-member select' });
  await cmdOrbat();
  await tap(`${mine} .orbat-unit-name`);
  await bring(mine);
  await shot('cmd-unit', { leader: '~Chef', radio: '~Fréquence radio', save: '=Enregistrer' });
  await cmdOrbat();
  await js(`[...document.querySelectorAll('.orbat-add')].at(-1).click()`);
  await sleep(300);
  await fill('.orbat-form input', 'Section Loup');
  await fill('.orbat-form select', 'section');
  await bring('.orbat-form');
  await shot('cmd-new', { form: '.orbat-form', create: '=Créer' });

  // Commandant : ordres et perks
  await player('commander');
  await tap('=Ouvrir les messages', 700);
  await tap('=Commandement', 700);
  await shot('command-chat', { tab: '=Commandement', list: '.chat-list' });
  await tap('=Fermer');
  await tap('=Ouvrir les messages', 700);
  await fill('.player-panel input.grow', 'Alpha et Bravo : assaut sur la ferme à 14 h 30.');
  await tap('.chat-order-btn');
  await shot('command-groups', { groups: '.order-groups' });
  await tap('=Tous');
  await tap('.chat-composer .btn-primary', 900);
  await shot('command-orders', { channel: '=Équipe', give: '.chat-order-btn', acks: '.chat-order:last-child' });
  await tap('=Fermer');
  await press('contextmenu', off(100, -120));
  await tap('=Perks');
  await shot('perks-wheel', { drone: '=Drone', jammer: '=Brouilleur' });
  await call('POST', `${G}/perks/drone/activate`, p.commander.token, { center: off(140, -240) });
  await player('commander');
  await look(off(60, -150), 15.6);
  await sleep(5000); // première révélation des ennemis
  await shot('drone', { chip: '.perk-chip' });

  // Commandant : préparer un plan dans le sandbox de la partie
  await player('commander');
  await tap('=Menu');
  await tap('=Sandbox', 900);
  await fill('#sandbox-name', 'Assaut sur la ferme');
  await shot('sandbox-new', { name: '~Nom du plan', orbat: '.player-panel .pick-list' });
  await tap('=Ouvrir le sandbox', 2500);
  const box = await js(`(() => { const s = JSON.parse(localStorage.getItem('bse.player')).state; return { token: s.token, id: s.profile.game.id }; })()`);
  await call('POST', `/games/${box.id}/objects`, box.token, { id: randomUUID(), shareScope: 'team', kind: 'arrow', geometry: { type: 'LineString', coordinates: [off(-60, 10), off(30, -130), off(130, -230)] }, style: { color: '#F2C14E', width: 5, arrowStyle: 'axis' }, label: 'Assaut' });
  await call('POST', `/games/${box.id}/objects`, box.token, { id: randomUUID(), shareScope: 'team', kind: 'polygon', geometry: poly([70, -310], [230, -310], [230, -180], [70, -180]), style: { color: '#EF4444', width: 3 }, label: 'Objectif' });
  await look(off(40, -110), 15.8);
  await shot('sandbox-map', { plan: '=Plan, invités et autorisations' });
  await tap('=Plan, invités et autorisations', 700);
  await shot('sandbox-panel', { back: '=Revenir à la partie', orbat: '=Inviter depuis l\'ORBAT', rights: '=Autorisations des invités', print: '=Imprimer la carte', keep: '=Garder sur l\'appareil' });
  await tap('=Autorisations des invités');
  await bring('=Autorisations des invités');
  await shot('sandbox-rights', { rights: '.player-panel details[open] .choice-row' });
  await tap('=Imprimer la carte', 2500);
  await shot('print', { options: '.print-options', sheets: '.print-sheets', go: '=Télécharger le PDF' });
  await tap('=Fermer');
  await tap('=Plan, invités et autorisations', 700);
  await tap('=Revenir à la partie', 900);
  await shot('sandbox-import', { list: '.import-list', go: '.import-go .btn-primary' });

  // Marshall
  await player('marshal');
  await shot('marshal', { whistle: '=Arbitrage', chat: '=Ouvrir les messages' });
  await tap('=Arbitrage', 700);
  await shot('referee', { visible: '~Visible des joueurs', pick: '=Noter un joueur' });

  // Orga en direct
  await as(session);
  await go(`/console${G}#live`);
  await look(C, 14.8);
  await shot('live', { map: '.live-map', tabs: '.live-side .chat-tabs' }, '.live-console');
  await shot('live-players', { team: '.live-side .rows:has(li:nth-child(3))' }, '.live-side .chat-tabs');
  await tap('=Zones', 700);
  await shot('zones', { tools: '.live-side .row-actions', list: '.live-side .rows', tab: '=Zones' }, '.live-side .chat-tabs');
  await tap('=Ferme', 700);
  await shot('zone-form', { name: '~Nom', type: '~Type' }, '.zone-form');
  await shot('zone-trigger', { when: '[aria-label="Quand"]', who: '[aria-label="Qui déclenche"]', alerted: '[aria-label="Alerter"]', message: '~Message' }, '=Déclencheurs');
  await tap('=Messages', 700);
  await shot('live-chat', { channels: '.chat-panel .chat-tabs', list: '.chat-list', composer: '.chat-composer' }, '.live-side');
  await tap('=Ordres', 700);
  await shot('live-orders', { form: '.live-side .chat-composer', acks: '.live-side .order-row' }, '.live-side');
  await tap('=Journal', 700);
  await shot('live-journal', { list: '.live-side .journal, .live-side ol, .live-side ul' }, '.live-side');
  await go(`/console${G}#perks`);
  await shot('perks', {}, '.perk-list');
  await go(`/console${G}#modes`);
  await shot('modes', { mode: '.mode-card[data-current]' }, '.console-main');
  await shot('flags', { place: '=+ Poser un drapeau' }, '.mode-map');
  await go(`/console${G}#missions`);
  await shot('missions', { create: '.missions-list .btn-primary', list: '.mission-lines' }, '.missions-list');
  await tap('=Nouvelle', 700);
  await fill('.mission-sheet input', 'Reprendre le moulin');
  await shot('mission-brief', { title: '~Titre', point: '=Placer le point' }, '.mission-sheet');
  await tap('=Attribuer');
  await shot('mission-send', { target: '.mission-sheet .choice-row', launch: '=À une heure', send: '=Envoyer la mission' }, '.mission-sheet');
  await go(`/console${G}#missions`);
  await tap('.mission-line', 700);
  await tap('=Suivi');
  await shot('mission-follow', { remind: '=Relancer', phases: '.mission-sheet .stack-tight', verdict: '.mission-sheet .mission-block:has(.mission-points)' }, '.mission-sheet');

  // Replay
  await go(`/console${G}/replay`);
  await look(C, 14.8);
  await js(`(() => { const e = document.querySelector('.replay-track input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, e.max - 5000); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await sleep(1500);
  await shot('replay', { view: '~Point de vue', trails: '~Traînées' });
  await shot('replay-side', { tabs: '.live-side .tabs' }, '.live-side');
  await shot('replay-time', { play: '.replay-play', speeds: '.replay-speeds', track: '.replay-track' }, '.replay-timeline');

  // Partie finie : « Mes parties » et le replay du joueur
  await player('soldier');
  await go('/games');
  await shot('games', { enter: '=Entrer' });
  await call('POST', `${G}/status`, O, { status: 'ended' });
  await go('/games');
  await until(`!!document.querySelector('.games-left')`);
  await shot('games-past', { replay: '=Replay', save: '=Enregistrer', left: '.games-left', export: '=Exporter mes parties' });
  await tap('=Replay', 2500);
  await js(`(() => { const e = document.querySelector('.replay-track input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, e.max - 5000); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await look(off(20, -40), 15.4);
  await shot('my-replay', { view: '~Point de vue', map: '.maplibregl-map' });

  writeFileSync(join(root, 'src', 'demo', 'shots.json'), `${JSON.stringify(shots, null, 1).replace(/\[\s+([^\]]+?)\s+\]/g, (_, l) => `[${l.replace(/\s+/g, ' ')}]`)}\n`);
  console.log(readdirSync(outDir).length, 'écrans');
  if (missing.length) throw new Error(missing.join('\n'));
} finally {
  for (const s of sockets) s.close();
  // Le compte provisoire emporte sa partie avec lui (D108).
  if (O) await call('DELETE', '/auth/me', O, { password }).then(() => console.log('compte et partie de démonstration effacés'), (e) => console.log('à effacer à la main :', e.message));
  if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(browserProc.pid), '/t', '/f'], { stdio: 'ignore' });
  else browserProc.kill();
  await sleep(1000);
  rmSync(profileDir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(0);
