/**
 * Partie d'essai à deux équipes : joueurs simulés qui marchent, zones, contacts et messages, de quoi voir travailler
 * les commandants sans personne sur le terrain. Écrit les deux invitations de grade Commandant, puis tourne jusqu'à
 * Ctrl+C, qui termine et archive la partie.
 *
 *   npm run simulate --workspace commander
 *
 * Compte orga : DEV_ORGA_EMAIL / DEV_ORGA_PASSWORD (voir .env.example). Jamais contre le vrai serveur.
 */
import { randomUUID } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import { LEVEL } from '@bse/shared';
import { destination, type LonLat } from '@web/objects/geometry';
import { api } from '../api';

const API = process.env.MAPLINK_URL ?? 'http://localhost:3000';
if (!['localhost', '127.0.0.1'].includes(new URL(API).hostname)) throw new Error('Simulation réservée à un serveur local.');
const email = process.env.DEV_ORGA_EMAIL;
const password = process.env.DEV_ORGA_PASSWORD;
if (!email || !password) throw new Error('DEV_ORGA_EMAIL et DEV_ORGA_PASSWORD sont requis (fichier .env).');

/** Campagne limousine : bois, champs, hameaux. */
const CENTER: LonLat = [1.615, 45.81];
/** De quoi voir l'emploi des types et des rôles : un groupe à deux équipes de feu, une reco, un groupe medic, un appui. */
const ORBAT = [
  { name: 'Alpha', kind: 'squad', symbol: 'infantry', parent: null, roles: ['leader', 'radio'] },
  { name: 'Alpha 1', kind: 'team', symbol: 'infantry', parent: 'Alpha', roles: ['leader', 'rifleman', 'rifleman', 'rifleman'] },
  { name: 'Alpha 2', kind: 'team', symbol: 'infantry', parent: 'Alpha', roles: ['leader', 'mg', 'rifleman', 'rifleman'] },
  { name: 'Bravo', kind: 'team', symbol: 'recon', parent: null, roles: ['leader', 'recon', 'sniper'] },
  { name: 'Charlie', kind: 'team', symbol: 'medic', parent: null, roles: ['medic', 'medic'] },
] as const;
const STEP_MS = 3_000;
const { token } = await api<{ token: string }>(API, '/auth/login', { method: 'POST', body: { email, password } });
const orga = <T>(path: string, body: unknown, method = 'POST') => api<T>(API, path, { method, body, token });

const square = (c: LonLat, half: number) => {
  const ring = [45, 135, 225, 315].map((b) => destination(c, b, half * Math.SQRT2));
  return { type: 'Polygon', coordinates: [[...ring, ring[0]!]] };
};

const game = await orga<{ id: string }>('/games', { name: 'Essai Commandant IA' });
const path = `/games/${game.id}`;
await orga(path, { modes: ['flags'] }, 'PATCH');
const zone = (name: string, type: string, c: LonLat, half: number) => orga(`${path}/zones`, { name, type, shape: 'polygon', geometry: square(c, half) });
await zone('Terrain', 'playArea', CENTER, 900);
await zone('Hameau', 'objective', CENTER, 90);
await zone('Étang', 'forbidden', destination(CENTER, 120, 450), 70);

const sockets: Socket[] = [];
const walkers: Array<{ socket: Socket; p: LonLat; bearing: number }> = [];
for (const side of [{ name: 'Bleus', color: '#3B82F6', from: 270 }, { name: 'Rouges', color: '#EF4444', from: 90 }]) {
  const team = await orga<{ id: string }>(`${path}/teams`, { name: side.name, color: side.color });
  const units: Array<{ id: string; name: string; roles: readonly string[] }> = [];
  for (const { parent, roles, ...unit } of ORBAT) {
    const parentId = units.find((u) => u.name === parent)?.id ?? null;
    units.push({ name: unit.name, roles, id: (await orga<{ id: string }>(`${path}/units`, { ...unit, teamId: team.id, parentId })).id });
  }
  if (side.from === 270) await orga(`${path}/status`, { status: 'open' });
  await orga(`${path}/flags`, { name: `Drapeau ${side.name}`, position: destination(CENTER, side.from, 500), ownerTeamId: team.id });
  const base = destination(CENTER, side.from, 700);
  for (const [u, unit] of units.entries()) {
    const invite = await orga<{ token: string }>(`${path}/invites`, { teamId: team.id, unitId: unit.id, level: LEVEL.player, maxUses: unit.roles.length });
    for (const [i, individualRole] of unit.roles.entries()) {
      const callsign = `${unit.name}-${i + 1}`;
      const joined = await api<{ token: string }>(API, `/invites/${invite.token}/accept`, { method: 'POST', body: { nickname: `${side.name} ${callsign}`, callsign, individualRole } });
      const socket = io(API, { path: '/realtime', auth: { token: joined.token }, transports: ['websocket'] });
      sockets.push(socket);
      walkers.push({ socket, p: destination(base, 45 + 90 * i, 15 + 80 * u), bearing: side.from + 180 });
      if (i || u > 1) continue;
      await api(API, `${path}/messages`, { method: 'POST', token: joined.token, body: { id: randomUUID(), channel: 'team', body: `${callsign} en place, on avance vers le hameau.` } });
      const contact = { id: randomUUID(), kind: 'marker', geometry: { type: 'Point', coordinates: destination(CENTER, side.from + 160 + 40 * u, 250) }, style: { iconKey: 'infantry', affiliation: 'hostile' }, label: 'Contact', shareScope: 'team' };
      await api(API, `${path}/objects`, { method: 'POST', token: joined.token, body: contact });
    }
  }
  const command = await orga<{ token: string }>(`${path}/invites`, { teamId: team.id, level: LEVEL.commander, maxUses: 1 });
  console.log(`Commandant des ${side.name} : ${API}/join/${command.token}`);
}
await orga(`${path}/status`, { status: 'running' });
console.log(`${walkers.length} joueurs simulés en marche. Ctrl+C pour terminer.`);

setInterval(() => {
  for (const w of walkers) {
    // Marche vers le centre avec un peu d'errance.
    w.bearing += (Math.random() - 0.5) * 30;
    w.p = destination(w.p, w.bearing, 1.2 * (STEP_MS / 1000));
    w.socket.emit('position', { lon: w.p[0], lat: w.p[1], accuracy: 5, heading: ((w.bearing % 360) + 360) % 360 });
  }
}, STEP_MS);

process.on('SIGINT', () => {
  void (async () => {
    for (const s of sockets) s.close();
    await orga(`${path}/status`, { status: 'ended' });
    await orga(`${path}/status`, { status: 'archived' });
    process.exit(0);
  })();
});
