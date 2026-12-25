import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Server as IoServer } from 'socket.io';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MapObject, Message, Order, PlayerProfile } from '@bse/shared';
import { Camps } from '../camps';
import { Store } from '../store';
import { createWeb } from '../web';
import { CENTER, GAME, marker, message, order, profile, state, TEAM, uuid } from './helpers';

/** Faux serveur MapLink : mêmes routes et mêmes événements, deux équipes dont l'une ne voit jamais l'autre. */
interface FakeTeam {
  invite: { level: number; teamName: string; gameName: string };
  profile: PlayerProfile;
  objects: MapObject[];
  messages: Message[];
  orders: Order[];
}
const RED = uuid(9);
let teams: Record<'blue' | 'red', FakeTeam>;
let revoked: Set<string>;
let calls: string[];
/** Retient la réponse des objets, pour jouer un événement pendant la relecture. */
let gate: Promise<void> | null;
let http: Server;
let io: IoServer;
let base: string;
let dir: string;
let camps: Camps;

const link = (who: string) => `https://exemple.test/join/${who}.jeton`;
const file = () => join(dir, 'state.json');
const until = (check: () => void) => vi.waitFor(check, { timeout: 5000, interval: 20 });
const enter = (side: 'A' | 'B', who: string) => camps.join(side, { api: base, link: link(who), callsign: 'Faucon' });
const online = (side: 'A' | 'B') => until(() => expect(camps.all[side].view().link).toBe('online'));

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'commander-'));
  revoked = new Set();
  calls = [];
  gate = null;
  const red = profile({ membershipId: uuid(20), team: { id: RED, name: 'Rouges' } });
  teams = {
    blue: { invite: { level: 2, teamName: 'Bleus', gameName: 'Essai' }, profile: profile(), objects: [marker(1, CENTER)], messages: [message(1, 'mot secret bleu')], orders: [] },
    red: { invite: { level: 2, teamName: 'Rouges', gameName: 'Essai' }, profile: red, objects: [], messages: [], orders: [] },
  };
  http = createServer((req, res) => {
    void (async () => {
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
      if (req.method === 'POST') {
        calls.push(`${who} ${path}`);
        return json(204);
      }
      const what = path.replace(`/games/${GAME}/`, '');
      if (what === 'objects') {
        const objects = t.objects;
        await gate;
        return json(200, objects);
      }
      return json(200, what === 'messages' ? t.messages : what === 'orders' ? t.orders : []);
    })();
  });
  io = new IoServer(http, { path: '/realtime' });
  io.use((socket, next) => {
    const who = String(socket.handshake.auth.token).replace('session-', '');
    if (revoked.has(who)) return next(new Error('UNAUTHENTICATED'));
    void socket.join(who);
    next();
  });
  io.on('connection', (socket) => {
    socket.emit('hello', { serverTime: new Date().toISOString() });
    socket.emit('snapshot', state().live);
  });
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  camps = new Camps(new Store(file()), base, () => {});
});

afterEach(async () => {
  camps.stop();
  await io.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('liaison avec MapLink', () => {
  it('rejoint par invitation, puis suit la partie en direct', async () => {
    await enter('A', 'blue');
    await online('A');
    expect(camps.all.A.view().summary).toContain('mot secret bleu');
    io.to('blue').emit('object:upserted', marker(2, CENTER, { label: 'Blindé' }));
    await until(() => expect(camps.all.A.view().summary).toContain('Blindé'));
    io.to('blue').emit('object:removed', { id: marker(2, CENTER).id });
    await until(() => expect(camps.all.A.view().summary).not.toContain('Blindé'));
  });

  it('refuse une invitation qui n\'est pas de grade Commandant, sans créer de joueur', async () => {
    teams.blue.invite.level = 5;
    await expect(enter('A', 'blue')).rejects.toThrow('grade Commandant');
    expect(calls).toEqual([]);
  });

  it('refuse deux commandants dans la même équipe ou dans deux parties', async () => {
    await enter('A', 'blue');
    await expect(enter('B', 'blue')).rejects.toThrow('déjà son commandant');
    teams.red.invite.gameName = 'Autre';
    await expect(enter('B', 'red')).rejects.toThrow('autre partie');
    // Même nom de partie, identifiant différent : découvert après l'adhésion, le bot ressort.
    teams.red.invite.gameName = 'Essai';
    teams.red.profile = { ...teams.red.profile, game: { ...teams.red.profile.game, id: uuid(77) } };
    await expect(enter('B', 'red')).rejects.toThrow('même partie');
    expect(calls).toEqual(['accept blue', 'accept red', 'red /me/logout']);
    expect(camps.all.B.view().link).toBe('none');
  });

  it('un double clic ne crée pas deux joueurs', async () => {
    const both = await Promise.allSettled([enter('A', 'blue'), enter('A', 'blue')]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(calls).toEqual(['accept blue']);
  });

  it('un camp ne reçoit rien de l\'autre', async () => {
    await enter('A', 'blue');
    await enter('B', 'red');
    await online('A');
    await online('B');
    io.to('blue').emit('message:new', message(2, 'second secret bleu'));
    await until(() => expect(camps.all.A.view().summary).toContain('second secret bleu'));
    expect(JSON.stringify(camps.all.B.view())).not.toContain('secret bleu');
  });

  it('un événement reçu pendant la relecture n\'est pas effacé par elle', async () => {
    let open = () => {};
    gate = new Promise((r) => (open = r));
    await enter('A', 'blue');
    await new Promise((r) => setTimeout(r, 150));
    io.to('blue').emit('object:removed', { id: marker(1, CENTER).id });
    io.to('blue').emit('object:upserted', marker(3, CENTER, { label: 'Pendant' }));
    await new Promise((r) => setTimeout(r, 100));
    open();
    await online('A');
    expect(camps.all.A.state!.objects.map((o) => o.label)).toEqual(['Pendant']);
  });

  it('revient après une coupure voulue par le serveur et relit tout', async () => {
    await enter('A', 'blue');
    await online('A');
    teams.blue.messages = [message(5, 'écrit pendant la coupure')];
    io.to('blue').disconnectSockets();
    await until(() => expect(camps.all.A.view().summary).toContain('écrit pendant la coupure'));
  });

  it('changé d\'équipe, il oublie tout de l\'ancienne', async () => {
    await enter('A', 'blue');
    await online('A');
    teams.blue = { ...teams.blue, profile: { ...teams.blue.profile, team: { id: RED, name: 'Rouges' } }, objects: [], messages: [] };
    io.to('blue').disconnectSockets();
    await until(() => expect(camps.all.A.state!.profile.team!.id).toBe(RED));
    expect(JSON.stringify(camps.all.A.view())).not.toContain('secret bleu');
  });

  it('session révoquée : il oublie la partie et le dit', async () => {
    await enter('A', 'blue');
    await online('A');
    revoked.add('blue');
    io.to('blue').disconnectSockets();
    await until(() => expect(camps.all.A.view().link).toBe('lost'));
    expect(camps.all.A.view().state).toBeNull();
    expect(readFileSync(file(), 'utf8')).not.toContain('session-blue');
  });

  it('reprend la partie après un redémarrage, puis la quitte', async () => {
    await enter('A', 'blue');
    camps.stop();
    camps = new Camps(new Store(file()), base, () => {});
    camps.resume();
    await online('A');
    await camps.all.A.leave();
    expect(calls).toContain('blue /me/logout');
    expect(camps.all.A.view().link).toBe('none');
    expect(readFileSync(file(), 'utf8')).not.toContain('session-blue');
  });

  it('accuse un arrêt de jeu, reçu en direct ou déjà là', async () => {
    teams.blue.orders = [order(1, 'stop'), order(2, 'stop', new Date().toISOString()), order(3, 'order')];
    await enter('A', 'blue');
    await online('A');
    await until(() => expect(calls.filter((c) => c.endsWith('/ack'))).toEqual([`blue /games/${GAME}/orders/${uuid(501)}/ack`]));
    io.to('blue').emit('order:new', order(4, 'stop'));
    await until(() => expect(calls.filter((c) => c.endsWith('/ack'))).toHaveLength(2));
  });
});

describe('web app locale', () => {
  let web: ReturnType<typeof createWeb>;
  let port: number;
  const call = (path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path, method: init.method ?? 'GET', headers: init.headers }, (res) => {
        let body = '';
        res.on('data', (c: Buffer) => {
          body += c.toString();
          if (path === '/api/events') {
            resolve({ status: res.statusCode!, body });
            req.destroy();
          }
        });
        res.on('end', () => resolve({ status: res.statusCode!, body }));
      });
      req.on('error', (e: NodeJS.ErrnoException) => e.code !== 'ECONNRESET' && reject(e));
      req.end(init.body);
    });
  const json = { 'content-type': 'application/json' };

  beforeEach(async () => {
    web = createWeb(camps, { ui: dir, icons: dir });
    await new Promise<void>((r) => web.server.listen(0, '127.0.0.1', r));
    port = (web.server.address() as AddressInfo).port;
  });
  afterEach(() => {
    web.server.closeAllConnections();
    web.server.close();
  });

  it('montre l\'état des camps, jamais le jeton de session', async () => {
    expect((await call('/api/camps/A/join', { method: 'POST', headers: json, body: JSON.stringify({ api: base, link: link('blue'), callsign: 'Faucon' }) })).status).toBe(204);
    await online('A');
    const { body } = await call('/api/events');
    expect(body).toContain(TEAM);
    expect(body).not.toContain('session-');
  });

  it('refuse un autre nom d\'hôte, un formulaire d\'un autre site et une sortie de dossier', async () => {
    expect((await call('/api/events', { headers: { host: 'pirate.test' } })).status).toBe(403);
    expect((await call('/api/camps/A/leave', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })).status).toBe(415);
    expect((await call('/..%2f..%2fpackage.json')).status).toBe(404);
  });

  it('refuse un serveur sans HTTPS et explique une erreur', async () => {
    const res = await call('/api/camps/A/join', { method: 'POST', headers: json, body: JSON.stringify({ api: 'http://exemple.test', link: link('blue'), callsign: 'Faucon' }) });
    expect(res.status).toBe(400);
    expect(res.body).toContain('HTTPS');
  });
});
