import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer as createH2 } from 'node:http2';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { io } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isWebPushEndpoint } from '@bse/shared';
import { apnsSender, fcmSender, vapidKeys, type PushDevice, type PushMessage } from '../push/senders.js';
import { createInvite, join, newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';

let app: FastifyInstance;
let orga: Headers;
let sent: Array<PushDevice & PushMessage>;
let gone: string[];
const settle = () => new Promise((r) => setTimeout(r, 250));

beforeAll(async () => {
  app = await testApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  orga = await newOrga(app);
  const fake = async (d: PushDevice, m: PushMessage) => {
    sent.push({ ...d, ...m });
    return !gone.includes(d.token);
  };
  app.push.senders = { web: fake, android: fake, ios: null };
});
afterAll(() => app.close());

/** Partie en cours, un joueur bleu et un rouge inscrits aux notifications, app fermée. */
async function scenario() {
  const s = await openGameWithTeams(app, orga);
  const member = async (body: object, name: string) => {
    const { headers } = await join(app, (await createInvite(app, orga, s.gameId, { level: 5, ...body })).json().token, name);
    const me = (await app.inject({ method: 'GET', url: '/api/v1/me', headers: headers! })).json();
    const token = `${name}-${randomUUID()}`;
    expect((await register(headers!, { platform: 'android', token })).statusCode).toBe(204);
    return { headers: headers!, id: me.membershipId as string, token };
  };
  const blue = await member({ teamId: s.blueId }, 'Bleu');
  const red = await member({ teamId: s.redId }, 'Rouge');
  const marshal = await member({ marshal: true }, 'Arbitre');
  await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/status`, headers: orga, payload: { status: 'running' } });
  sent = [];
  gone = [];
  return { ...s, blue, red, marshal };
}
const register = (headers: Headers, payload: object) => app.inject({ method: 'PUT', url: '/api/v1/me/push', headers, payload });
const message = (gameId: string, headers: Headers, body: object) =>
  app.inject({ method: 'POST', url: `/api/v1/games/${gameId}/messages`, headers, payload: { id: randomUUID(), body: 'Contact au nord', ...body } });
const names = () => sent.map((x) => x.token.split('-')[0]).sort();

describe('notifications app fermée (D144)', () => {
  it('même cloisonnement que le temps réel : ni l\'adversaire, ni le Marshall, ni l\'auteur', async () => {
    const s = await scenario();
    const ally = (await join(app, (await createInvite(app, orga, s.gameId, { teamId: s.blueId, level: 5 })).json().token, 'Allié')).headers!;
    expect((await message(s.gameId, ally, { channel: 'team' })).statusCode).toBe(200);
    await settle();
    expect(names()).toEqual(['Bleu']);
    expect(sent[0]).toMatchObject({ title: 'Allié', body: 'Contact au nord', tag: 'msg-team' });
    sent = [];
    await message(s.gameId, s.blue.headers, { channel: 'team' });
    await settle();
    expect(sent).toEqual([]);
  });

  it('auteur bloqué, joueur sorti ou appareil disparu : plus rien', async () => {
    const s = await scenario();
    const ally = (await join(app, (await createInvite(app, orga, s.gameId, { teamId: s.blueId, level: 5 })).json().token, 'Allié')).headers!;
    const allyId = (await app.inject({ method: 'GET', url: '/api/v1/me', headers: ally })).json().membershipId;
    await register(s.blue.headers, { platform: 'android', token: s.blue.token, blocked: [allyId] });
    await message(s.gameId, ally, { channel: 'team' });
    await settle();
    expect(sent).toEqual([]);

    await register(s.blue.headers, { platform: 'android', token: s.blue.token });
    gone = [s.blue.token];
    await message(s.gameId, ally, { channel: 'team' });
    await settle();
    await message(s.gameId, ally, { channel: 'team' });
    await settle();
    expect(sent).toHaveLength(1);

    await app.inject({ method: 'POST', url: '/api/v1/me/logout', headers: s.red.headers });
    sent = [];
    await message(s.gameId, orga, { channel: 'orga' });
    await settle();
    expect(names()).toEqual(['Arbitre']);
  });

  it('app ouverte : elle prévient elle-même ; page cachée : le serveur prend le relais ; arrêt de jeu : tout le monde, puis la reprise', async () => {
    const s = await scenario();
    const socket = io(`http://127.0.0.1:${(app.server.address() as AddressInfo).port}`, { path: '/realtime', transports: ['websocket'], auth: { token: s.blue.headers.authorization.slice(7) } });
    await new Promise<void>((r) => socket.on('snapshot', () => r()));
    await message(s.gameId, orga, { channel: 'orga', teamId: s.blueId });
    await settle();
    // L'Arbitre lit le canal orga lui aussi, app fermée.
    expect(names()).toEqual(['Arbitre']);
    sent = [];
    socket.emit('away', { away: true });
    await settle();
    await message(s.gameId, orga, { channel: 'orga', teamId: s.blueId });
    await settle();
    expect(names()).toEqual(['Arbitre', 'Bleu']);
    socket.emit('away', { away: false });
    await settle();

    sent = [];
    await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/stop`, headers: orga, payload: { id: randomUUID(), body: 'Cessez le feu.' } });
    await settle();
    expect(names()).toEqual(['Arbitre', 'Bleu', 'Rouge']);
    sent = [];
    await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/status`, headers: orga, payload: { status: 'running' } });
    await settle();
    expect(sent.map((x) => [x.title, x.tag])).toEqual(Array(3).fill(['Le jeu reprend', 'game-stop']));
    socket.close();
  });

  it('le serveur n\'appelle jamais une adresse choisie par le joueur', async () => {
    for (const bad of ['https://10.0.0.1/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.pirate.fr/x', 'https://fcm.googleapis.com:8443/x', 'https://notify.windows.com.fr/x']) expect(isWebPushEndpoint(bad)).toBe(false);
    for (const ok of ['https://fcm.googleapis.com/fcm/send/abc', 'https://web.push.apple.com/abc', 'https://wns2-par02p.notify.windows.com/w/?token=x']) expect(isWebPushEndpoint(ok)).toBe(true);
    const s = await scenario();
    expect((await register(s.blue.headers, { platform: 'web', token: 'https://192.168.1.1/x', keys: { p256dh: 'a', auth: 'b' } })).statusCode).toBe(400);
    expect((await register(orga, { platform: 'android', token: 'x'.repeat(30) })).statusCode).toBe(403);
  });

  it('formats d\'envoi : Apple et Firebase, contre de faux serveurs', async () => {
    const msg = { title: 'Arrêt de jeu', body: 'Cessez le feu.', tag: 'game-stop' };
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    const seen: Array<{ headers: Record<string, unknown>; body: string }> = [];
    const apple = createH2((req, res) => {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        seen.push({ headers: req.headers, body });
        const dead = req.url!.endsWith('/dead');
        res.writeHead(dead ? 410 : 200).end(dead ? '{"reason":"Unregistered"}' : '');
      });
    }).listen(0);
    const ios = apnsSender({ key: Buffer.from(ec).toString('base64'), keyId: 'K', teamId: 'T', topic: 'app' }, `http://127.0.0.1:${(apple.address() as AddressInfo).port}`);
    expect(await ios({ token: 'live', keys: null }, msg)).toBe(true);
    expect(await ios({ token: 'dead', keys: null }, msg)).toBe(false);
    expect(seen[0]!.headers).toMatchObject({ ':path': '/3/device/live', 'apns-topic': 'app', 'apns-push-type': 'alert', 'apns-collapse-id': 'game-stop' });
    expect(JSON.parse(seen[0]!.body).aps.alert).toEqual({ title: msg.title, body: msg.body });
    apple.close();

    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    let logins = 0;
    const google = createServer((req, res) => {
      if (req.url === '/token') {
        logins++;
        return res.end('{"access_token":"jeton"}');
      }
      expect(req.headers.authorization).toBe('Bearer jeton');
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        const { message } = JSON.parse(body);
        expect(message).toMatchObject({ notification: { title: msg.title }, android: { priority: 'HIGH', notification: { tag: 'game-stop', channel_id: 'game' } } });
        res.writeHead(message.token === 'dead' ? 404 : 200).end('{}');
      });
    }).listen(0);
    const base = `http://127.0.0.1:${(google.address() as AddressInfo).port}`;
    const account = Buffer.from(JSON.stringify({ project_id: 'p', client_email: 'c@p', private_key: rsa, token_uri: `${base}/token` })).toString('base64');
    const android = fcmSender(account, { api: base });
    expect(await Promise.all([android({ token: 'live', keys: null }, msg), android({ token: 'dead', keys: null }, msg)])).toEqual([true, false]);
    expect(logins).toBe(1);
    google.close();
    expect(vapidKeys('s')).toEqual(vapidKeys('s'));
  });
});
