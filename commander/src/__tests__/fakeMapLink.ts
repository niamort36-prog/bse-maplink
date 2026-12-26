import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server as IoServer } from 'socket.io';
import type { Flag, LiveSnapshot, MapObject, Message, Order, PlayerProfile, Zone } from '@bse/shared';
import { CENTER, GAME, marker, message, profile, state, uuid, zone } from './helpers';

/** Faux serveur MapLink : mêmes routes et mêmes événements, deux équipes dont l'une ne voit jamais l'autre. */
interface FakeTeam {
  invite: { level: number; teamName: string; gameName: string };
  profile: PlayerProfile;
  objects: MapObject[];
  zones: Zone[];
  messages: Message[];
  orders: Order[];
  /** Photo du temps réel ; par défaut celle des essais. */
  live?: LiveSnapshot;
  flags?: Flag[];
  /** Réponses des routes du mode de jeu et des perks, par chemin (« flag-state », « perks »…). */
  mode?: Record<string, unknown>;
}
export const RED = uuid(9);

export async function fakeMapLink() {
  const red = profile({ membershipId: uuid(20), callsign: 'Vautour', nickname: 'Vautour (IA)', team: { id: RED, name: 'Rouges' } });
  const fake = {
    base: '',
    /** Écritures reçues : « camp chemin ». */
    calls: [] as string[],
    /** Corps de ces écritures. */
    sent: [] as Array<{ who: string; method: string; path: string; body: Record<string, unknown> | null }>,
    revoked: new Set<string>(),
    /** Retient la réponse des objets, pour jouer un événement pendant la relecture. */
    gate: null as Promise<void> | null,
    /** Code renvoyé aux écritures, pour jouer une panne. */
    failWrites: 0,
    failed: 0,
    teams: {
      blue: { invite: { level: 2, teamName: 'Bleus', gameName: 'Essai' }, profile: profile(), objects: [marker(1, CENTER)], zones: [zone(1, 'playArea', CENTER)], messages: [message(1, 'mot secret bleu')], orders: [] },
      red: { invite: { level: 2, teamName: 'Rouges', gameName: 'Essai' }, profile: red, objects: [], zones: [], messages: [], orders: [] },
    } as Record<'blue' | 'red', FakeTeam>,
    io: null as unknown as IoServer,
    close: async () => {
      await fake.io.close();
    },
  };
  const http: Server = createServer((req, res) => {
    void (async () => {
      const { teams, calls, revoked } = fake;
      const path = req.url!.replace('/api/v1', '');
      const json = (status: number, body?: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(body === undefined ? undefined : JSON.stringify(body));
      const invite = /^\/invites\/(\w+)\.jeton\/(preview|accept)$/.exec(path);
      if (invite) {
        const t = teams[invite[1] as 'blue' | 'red'];
        if (invite[2] === 'preview') return json(200, { ...t.invite, gameStatus: 'running', unitName: null, rankLabel: t.invite.level === 2 ? 'Commandant' : 'Soldat', marshal: false });
        calls.push(`accept ${invite[1]}`);
        return json(200, { kind: 'player', token: `session-${invite[1]}`, profile: t.profile });
      }
      const who = req.headers.authorization?.replace('Bearer session-', '') ?? '';
      if (revoked.has(who) || !(who in teams)) return json(401, { error: { code: 'UNAUTHENTICATED', message: 'Session inconnue.' } });
      const t = teams[who as 'blue' | 'red'];
      if (path === '/me') return json(200, t.profile);
      if (req.method !== 'GET') {
        let text = '';
        for await (const c of req) text += String(c);
        if (fake.failWrites && ++fake.failed) return json(fake.failWrites, { error: { code: 'X', message: 'Panne.' } });
        calls.push(`${who} ${path}`);
        fake.sent.push({ who, method: req.method!, path: path.replace(`/games/${GAME}/`, ''), body: text ? (JSON.parse(text) as Record<string, unknown>) : null });
        return json(204);
      }
      const what = path.replace(`/games/${GAME}/`, '');
      if (what === 'objects') {
        const objects = t.objects;
        await fake.gate;
        return json(200, objects);
      }
      return json(200, what === 'messages' ? t.messages : what === 'orders' ? t.orders : what === 'zones' ? t.zones : what === 'flags' ? (t.flags ?? []) : (t.mode?.[what] ?? []));
    })();
  });
  fake.io = new IoServer(http, { path: '/realtime' });
  fake.io.use((socket, next) => {
    const who = String(socket.handshake.auth.token).replace('session-', '');
    if (fake.revoked.has(who)) return next(new Error('UNAUTHENTICATED'));
    void socket.join(who);
    next();
  });
  fake.io.on('connection', (socket) => {
    socket.emit('hello', { serverTime: new Date().toISOString() });
    const who = String(socket.handshake.auth.token).replace('session-', '') as 'blue' | 'red';
    socket.emit('snapshot', fake.teams[who]?.live ?? state().live);
  });
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  fake.base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  return fake;
}
export type FakeMapLink = Awaited<ReturnType<typeof fakeMapLink>>;
