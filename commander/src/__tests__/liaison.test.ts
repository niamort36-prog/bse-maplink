import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Brain } from '../brain';
import { Camps } from '../camps';
import { Store } from '../store';
import { createWeb } from '../web';
import { fakeMapLink, RED, type FakeMapLink } from './fakeMapLink';
import { CENTER, GAME, marker, message, order, TEAM, uuid } from './helpers';

let fake: FakeMapLink;
let dir: string;
let camps: Camps;

const link = (who: string) => `https://exemple.test/join/${who}.jeton`;
const file = () => join(dir, 'state.json');
const until = (check: () => void) => vi.waitFor(check, { timeout: 5000, interval: 20 });
const enter = (side: 'A' | 'B', who: string) => camps.join(side, { api: fake.base, link: link(who), callsign: 'Faucon' });
const online = (side: 'A' | 'B') => until(() => expect(camps.all[side].view().link).toBe('online'));

/** Sans Ollama : rien ici n'a besoin de l'IA. */
const open = () => {
  const store = new Store(file());
  return new Camps(store, new Brain('http://127.0.0.1:9', () => undefined, () => {}), fake.base, () => {});
};

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'commander-'));
  fake = await fakeMapLink();
  camps = open();
});

afterEach(async () => {
  camps.stop();
  await fake.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('liaison avec MapLink', () => {
  it('rejoint par invitation, puis suit la partie en direct', async () => {
    await enter('A', 'blue');
    await online('A');
    expect(camps.all.A.view().summary).toContain('mot secret bleu');
    fake.io.to('blue').emit('object:upserted', marker(2, CENTER, { label: 'Blindé' }));
    await until(() => expect(camps.all.A.view().summary).toContain('Blindé'));
    fake.io.to('blue').emit('object:removed', { id: marker(2, CENTER).id });
    await until(() => expect(camps.all.A.view().summary).not.toContain('Blindé'));
  });

  it('refuse une invitation qui n\'est pas de grade Commandant, sans créer de joueur', async () => {
    fake.teams.blue.invite.level = 5;
    await expect(enter('A', 'blue')).rejects.toThrow('grade Commandant');
    expect(fake.calls).toEqual([]);
  });

  it('refuse deux commandants dans la même équipe ou dans deux parties', async () => {
    await enter('A', 'blue');
    await expect(enter('B', 'blue')).rejects.toThrow('déjà son commandant');
    fake.teams.red.invite.gameName = 'Autre';
    await expect(enter('B', 'red')).rejects.toThrow('autre partie');
    // Même nom de partie, identifiant différent : découvert après l'adhésion, le bot ressort.
    fake.teams.red.invite.gameName = 'Essai';
    fake.teams.red.profile = { ...fake.teams.red.profile, game: { ...fake.teams.red.profile.game, id: uuid(77) } };
    await expect(enter('B', 'red')).rejects.toThrow('même partie');
    expect(fake.calls).toEqual(['accept blue', 'accept red', 'red /me/logout']);
    expect(camps.all.B.view().link).toBe('none');
  });

  it('un double clic ne crée pas deux joueurs', async () => {
    const both = await Promise.allSettled([enter('A', 'blue'), enter('A', 'blue')]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(fake.calls).toEqual(['accept blue']);
  });

  it('un camp ne reçoit rien de l\'autre', async () => {
    await enter('A', 'blue');
    await enter('B', 'red');
    await online('A');
    await online('B');
    fake.io.to('blue').emit('message:new', message(2, 'second secret bleu'));
    await until(() => expect(camps.all.A.view().summary).toContain('second secret bleu'));
    expect(JSON.stringify(camps.all.B.view())).not.toContain('secret bleu');
  });

  it('un événement reçu pendant la relecture n\'est pas effacé par elle', async () => {
    let release = () => {};
    fake.gate = new Promise((r) => (release = r));
    await enter('A', 'blue');
    await new Promise((r) => setTimeout(r, 150));
    fake.io.to('blue').emit('object:removed', { id: marker(1, CENTER).id });
    fake.io.to('blue').emit('object:upserted', marker(3, CENTER, { label: 'Pendant' }));
    await new Promise((r) => setTimeout(r, 100));
    release();
    await online('A');
    expect(camps.all.A.commander.state!.objects.map((o) => o.label)).toEqual(['Pendant']);
  });

  it('revient après une coupure voulue par le serveur et relit tout', async () => {
    await enter('A', 'blue');
    await online('A');
    fake.teams.blue.messages = [message(5, 'écrit pendant la coupure')];
    fake.io.to('blue').disconnectSockets();
    await until(() => expect(camps.all.A.view().summary).toContain('écrit pendant la coupure'));
  });

  it('changé d\'équipe, il oublie tout de l\'ancienne', async () => {
    await enter('A', 'blue');
    await online('A');
    fake.teams.blue = { ...fake.teams.blue, profile: { ...fake.teams.blue.profile, team: { id: RED, name: 'Rouges' } }, objects: [], messages: [] };
    fake.io.to('blue').disconnectSockets();
    await until(() => expect(camps.all.A.commander.state!.profile.team!.id).toBe(RED));
    expect(JSON.stringify(camps.all.A.view())).not.toContain('secret bleu');
  });

  it('session révoquée : il oublie la partie et le dit', async () => {
    await enter('A', 'blue');
    await online('A');
    fake.revoked.add('blue');
    fake.io.to('blue').disconnectSockets();
    await until(() => expect(camps.all.A.view().link).toBe('lost'));
    expect(camps.all.A.view().state).toBeNull();
    expect(readFileSync(file(), 'utf8')).not.toContain('session-blue');
  });

  it('reprend la partie après un redémarrage, puis la quitte', async () => {
    await enter('A', 'blue');
    camps.stop();
    camps = open();
    camps.resume();
    await online('A');
    await camps.all.A.commander.leave();
    expect(fake.calls).toContain('blue /me/logout');
    expect(camps.all.A.view().link).toBe('none');
    expect(readFileSync(file(), 'utf8')).not.toContain('session-blue');
  });

  it('accuse un arrêt de jeu, reçu en direct ou déjà là', async () => {
    fake.teams.blue.orders = [order(1, 'stop'), order(2, 'stop', new Date().toISOString()), order(3, 'order')];
    await enter('A', 'blue');
    await online('A');
    await until(() => expect(fake.calls.filter((c) => c.endsWith('/ack'))).toEqual([`blue /games/${GAME}/orders/${uuid(501)}/ack`]));
    fake.io.to('blue').emit('order:new', order(4, 'stop'));
    await until(() => expect(fake.calls.filter((c) => c.endsWith('/ack'))).toHaveLength(2));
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
    expect((await call('/api/camps/A/join', { method: 'POST', headers: json, body: JSON.stringify({ api: fake.base, link: link('blue'), callsign: 'Faucon' }) })).status).toBe(204);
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
