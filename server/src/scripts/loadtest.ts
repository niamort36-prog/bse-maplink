/**
 * Test de charge (§12, phase 10) : N joueurs simulés rejoignent une partie
 * neuve par QR, se connectent en temps réel et se déplacent pendant la
 * durée voulue, avec une zone à déclencheur, un drone par équipe et un peu
 * de chat. On mesure ce qu'un joueur vit : délai d'accusé de ses positions,
 * délai de réception des positions de ses coéquipiers, erreurs.
 *
 *   npm run loadtest --workspace server -- --players 200 --duration 120
 *
 * Compte orga : DEV_ORGA_EMAIL / DEV_ORGA_PASSWORD (voir .env.example).
 * La partie créée est terminée puis archivée à la fin.
 */
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { io, type Socket } from 'socket.io-client';

const { values: args } = parseArgs({
  options: {
    api: { type: 'string', default: 'http://localhost:3000' },
    players: { type: 'string', default: '200' },
    duration: { type: 'string', default: '120' },
    interval: { type: 'string', default: '3000' },
  },
});
const API = args.api!.replace(/\/$/, '');
const PLAYERS = Number(args.players);
const DURATION_MS = Number(args.duration) * 1000;
const INTERVAL_MS = Number(args.interval);
const CENTER = { lon: 2.25, lat: 47.28 };
/** Un mètre en degrés, à cette latitude. */
const M_LAT = 1 / 111_320;
const M_LON = 1 / (111_320 * Math.cos((CENTER.lat * Math.PI) / 180));

const email = process.env.DEV_ORGA_EMAIL;
const password = process.env.DEV_ORGA_PASSWORD;
if (!email || !password) throw new Error('DEV_ORGA_EMAIL et DEV_ORGA_PASSWORD sont requis (fichier .env).');

async function call<T>(path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const res = await fetch(`${API}/api/v1${path}`, {
    method: init.method ?? 'GET',
    headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} → ${res.status} ${JSON.stringify(data)}`);
  return data as T;
}

const pct = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]! : NaN);
const summary = (list: number[]) => {
  const s = [...list].sort((a, b) => a - b);
  return { n: s.length, p50: pct(s, 50), p95: pct(s, 95), p99: pct(s, 99), max: s.at(-1) ?? NaN };
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errors = new Map<string, number>();
const fail = (code: string) => errors.set(code, (errors.get(code) ?? 0) + 1);

async function main() {
  const { token: orga } = await call<{ token: string }>('/auth/login', { method: 'POST', body: { email, password } });
  const game = await call<{ id: string }>('/games', { method: 'POST', token: orga, body: { name: `Test de charge ${new Date().toISOString().slice(0, 16)}` } });
  const teams = [
    await call<{ id: string }>(`/games/${game.id}/teams`, { method: 'POST', token: orga, body: { name: 'Bleus', color: '#3B82F6' } }),
    await call<{ id: string }>(`/games/${game.id}/teams`, { method: 'POST', token: orga, body: { name: 'Rouges', color: '#EF4444' } }),
  ];
  await call(`/games/${game.id}/status`, { method: 'POST', token: orga, body: { status: 'open' } });

  // Une zone à déclencheur au centre : chaque position passe par l'évaluation PostGIS.
  const d = 150;
  const ring = [[-d, -d], [d, -d], [d, d], [-d, d], [-d, -d]].map(([x, y]) => [CENTER.lon + x! * M_LON, CENTER.lat + y! * M_LAT]);
  await call(`/games/${game.id}/zones`, {
    method: 'POST',
    token: orga,
    body: { name: 'Objectif', shape: 'polygon', type: 'objective', geometry: { type: 'Polygon', coordinates: [ring] }, triggers: [{ id: randomUUID(), on: 'enter' }] },
  });

  // Invitations : 25 adhésions par QR (la limite de débit est par IP et par jeton, D23).
  const perInvite = 25;
  const invites: string[][] = [[], []];
  for (const [t, team] of teams.entries()) {
    for (let i = 0; i < Math.ceil(Math.ceil(PLAYERS / 2) / perInvite); i++) {
      const inv = await call<{ token: string }>(`/games/${game.id}/invites`, { method: 'POST', token: orga, body: { teamId: team.id, level: 5, maxUses: perInvite } });
      invites[t]!.push(inv.token);
    }
  }

  console.log(`Partie ${game.id} : ${PLAYERS} joueurs vont rejoindre…`);
  const t0 = Date.now();
  const players: Array<{ token: string; membershipId: string; teamIndex: number }> = [];
  for (let start = 0; start < PLAYERS; start += 20) {
    const batch = Array.from({ length: Math.min(20, PLAYERS - start) }, (_, k) => start + k);
    const joined = await Promise.all(
      batch.map(async (i) => {
        // Équipes alternées : joueur pair chez les Bleus, impair chez les Rouges.
        const teamIndex = i % 2;
        const res = await call<{ token: string; profile: { membershipId: string } }>(`/invites/${invites[teamIndex]![Math.floor(i / 2 / perInvite)]}/accept`, {
          method: 'POST',
          body: { nickname: `Sim${i}`, callsign: `SIM-${i}`, individualRole: 'rifleman' },
        });
        return { token: res.token, membershipId: res.profile.membershipId, teamIndex };
      }),
    );
    players.push(...joined);
  }
  console.log(`Adhésions : ${players.length} en ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  await call(`/games/${game.id}/status`, { method: 'POST', token: orga, body: { status: 'running' } });
  // Un drone par équipe sur le centre : révélations toutes les 5 s pendant tout le test.
  for (const team of teams) {
    await call(`/games/${game.id}/teams/${team.id}/perks/drone`, {
      method: 'PUT',
      token: orga,
      body: { uses: null, allowedLevels: [5], cooldownSec: 0, params: { diameter: 600, arrivalSec: 0, refreshSec: 5, durationSec: Math.ceil(DURATION_MS / 1000) + 30 } },
    });
  }

  // Connexions temps réel.
  const ackLatency: number[] = [];
  const fanoutLatency: number[] = [];
  let received = 0;
  let reveals = 0;
  let sent = 0;
  const sockets: Socket[] = [];
  const t1 = Date.now();
  await Promise.all(
    players.map(
      (p) =>
        new Promise<void>((resolve) => {
          const socket = io(API, { path: '/realtime', auth: { token: p.token }, transports: ['websocket'] });
          sockets.push(socket);
          socket.on('member:position', ({ position }: { position: { recordedAt: string } }) => {
            received++;
            fanoutLatency.push(Date.now() - Date.parse(position.recordedAt));
          });
          socket.on('perk:reveal', () => reveals++);
          socket.once('hello', () => resolve());
          socket.on('connect_error', (e) => {
            fail(`connect:${e.message}`);
            resolve();
          });
        }),
    ),
  );
  console.log(`Sockets : ${sockets.filter((s) => s.connected).length}/${players.length} connectées en ${((Date.now() - t1) / 1000).toFixed(1)} s`);
  for (const team of teams) {
    const launcher = players.find((p) => teams[p.teamIndex] === team)!;
    await call(`/games/${game.id}/perks/drone/activate`, { method: 'POST', token: launcher.token, body: { center: [CENTER.lon, CENTER.lat] } }).catch(() => fail('perk'));
  }

  // Déplacements : marche aléatoire à ~1,5 m/s, dans un carré de 1,2 km.
  const end = Date.now() + DURATION_MS;
  let chatSent = 0;
  await Promise.all(
    players.map(async (p, i) => {
      const socket = sockets[i]!;
      let x = (Math.random() - 0.5) * 1200;
      let y = (Math.random() - 0.5) * 1200;
      await sleep(Math.random() * INTERVAL_MS);
      let nextChat = Date.now() + 30_000 + Math.random() * 60_000;
      while (Date.now() < end) {
        const angle = Math.random() * 2 * Math.PI;
        x = Math.max(-600, Math.min(600, x + Math.cos(angle) * 1.5 * (INTERVAL_MS / 1000)));
        y = Math.max(-600, Math.min(600, y + Math.sin(angle) * 1.5 * (INTERVAL_MS / 1000)));
        if (socket.connected) {
          const at = Date.now();
          sent++;
          socket.emit('position', { lon: CENTER.lon + x * M_LON, lat: CENTER.lat + y * M_LAT, accuracy: 5 }, (res: { ok: boolean; code?: string }) => {
            ackLatency.push(Date.now() - at);
            if (!res.ok) fail(`position:${res.code}`);
          });
        } else fail('déconnecté');
        if (Date.now() > nextChat) {
          nextChat = Date.now() + 60_000;
          chatSent++;
          void call(`/games/${game.id}/messages`, { method: 'POST', token: p.token, body: { id: randomUUID(), channel: 'team', body: 'RAS' } }).catch(() => fail('chat'));
        }
        await sleep(INTERVAL_MS);
      }
    }),
  );
  await sleep(1500);

  const seconds = DURATION_MS / 1000;
  const report = {
    joueurs: players.length,
    durée_s: seconds,
    positions_envoyées: sent,
    positions_par_s: +(sent / seconds).toFixed(1),
    messages_chat: chatSent,
    accusé_ms: summary(ackLatency),
    diffusion_ms: summary(fanoutLatency),
    positions_reçues_par_s: +(received / seconds).toFixed(0),
    révélations_drone: reveals,
    erreurs: Object.fromEntries(errors),
  };
  console.log(JSON.stringify(report, null, 2));

  for (const s of sockets) s.close();
  await call(`/games/${game.id}/status`, { method: 'POST', token: orga, body: { status: 'ended' } });
  await call(`/games/${game.id}/status`, { method: 'POST', token: orga, body: { status: 'archived' } });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
