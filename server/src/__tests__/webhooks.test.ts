import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { createInvite, join, newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';
import { verify } from '../integrations/webhooks/sign.js';
import { isPrivateAddress, unsafeTarget } from '../integrations/webhooks/ssrf.js';

let app: FastifyInstance;
let orga: Headers;
let receiver: Server;
let target: string;
const received: Array<{ headers: IncomingHttpHeaders; body: string }> = [];
/** Réponses imposées au prochain appel (par défaut 200). */
const nextStatus: number[] = [];

beforeAll(async () => {
  app = await testApp();
  orga = await newOrga(app);
  receiver = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      received.push({ headers: req.headers, body });
      res.writeHead(nextStatus.shift() ?? 200).end();
    });
  });
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
  const addr = receiver.address();
  if (!addr || typeof addr === 'string') throw new Error('adresse');
  target = `http://127.0.0.1:${addr.port}/hook`;
});
afterAll(async () => {
  await app.close();
  receiver.close();
});

const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const events = (gameId: string) => received.map((r) => JSON.parse(r.body)).filter((p) => p.gameId === gameId);

describe('webhooks (§10)', () => {
  it('événements choisis seulement, corps signé HMAC vérifiable', async () => {
    const s = await openGameWithTeams(app, orga);
    const res = await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/webhooks`, headers: orga, payload: { url: target, events: ['member.joined', 'message.created'] } });
    expect(res.statusCode).toBe(201);
    const { webhook, secret } = res.json();
    expect(secret.startsWith('whsec_')).toBe(true);
    // Le secret n'est plus jamais renvoyé.
    expect(JSON.stringify((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/webhooks`, headers: orga })).json())).not.toContain(secret);

    const player = (await join(app, (await createInvite(app, orga, s.gameId, { teamId: s.blueId, level: 5 })).json().token, 'Arrivant')).headers!;
    await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/messages`, headers: player, payload: { id: randomUUID(), channel: 'team', body: 'Contact' } });
    await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/status`, headers: orga, payload: { status: 'running' } }); // non abonné
    await settle();

    const got = events(s.gameId);
    expect(got.map((e) => e.event)).toEqual(['member.joined', 'message.created']);
    expect(got[0].data.member.nickname).toBe('Arrivant');
    expect(got[1].data.message.body).toBe('Contact');
    const delivery = received.find((r) => JSON.parse(r.body).gameId === s.gameId)!;
    expect(delivery.headers['x-bse-event']).toBe('member.joined');
    expect(verify(secret, String(delivery.headers['x-bse-timestamp']), delivery.body, String(delivery.headers['x-bse-signature']))).toBe(true);
    expect(verify('whsec_autre', String(delivery.headers['x-bse-timestamp']), delivery.body, String(delivery.headers['x-bse-signature']))).toBe(false);

    const hooks = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/webhooks`, headers: orga })).json();
    expect(hooks[0]).toMatchObject({ id: webhook.id, lastStatus: 200, failures: 0 });
  });

  it('les événements du journal (entrée de zone, perk…) passent aussi, et l\'essai « ping » répond', async () => {
    const s = await openGameWithTeams(app, orga);
    const { webhook } = (await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/webhooks`, headers: orga, payload: { url: target, events: ['game.status', 'member.removed'] } })).json();
    const ping = await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/webhooks/${webhook.id}/ping`, headers: orga });
    expect(ping.json()).toEqual({ status: 200, error: null });
    await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/status`, headers: orga, payload: { status: 'running' } });
    const player = await join(app, (await createInvite(app, orga, s.gameId, { teamId: s.blueId, level: 5 })).json().token, 'Retiré');
    const me = (await app.inject({ method: 'GET', url: '/api/v1/me', headers: player.headers! })).json();
    await app.inject({ method: 'DELETE', url: `/api/v1/games/${s.gameId}/members/${me.membershipId}`, headers: orga });
    await settle();
    expect(events(s.gameId).map((e) => e.event)).toEqual(['ping', 'game.status', 'member.removed']);
    expect(events(s.gameId)[1].data).toEqual({ status: 'running' });
  });

  it('un échec serveur est retenté', async () => {
    const s = await openGameWithTeams(app, orga);
    await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/webhooks`, headers: orga, payload: { url: target, events: ['game.status'] } });
    nextStatus.push(500);
    await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/status`, headers: orga, payload: { status: 'running' } });
    await settle(2_600);
    const tries = received.filter((r) => JSON.parse(r.body).gameId === s.gameId);
    expect(tries).toHaveLength(2);
    expect(JSON.parse(tries[0]!.body).id).toBe(JSON.parse(tries[1]!.body).id);
  }, 10_000);

  it('un joueur ne règle pas de webhook', async () => {
    const s = await openGameWithTeams(app, orga);
    const player = (await join(app, (await createInvite(app, orga, s.gameId, { teamId: s.blueId, level: 2 })).json().token, 'Chef')).headers!;
    const res = await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/webhooks`, headers: player, payload: { url: target, events: ['game.status'] } });
    expect(res.statusCode).toBe(404);
  });
});

describe('protection contre les adresses internes (SSRF)', () => {
  it('HTTPS obligatoire et adresses internes refusées en production', async () => {
    expect(await unsafeTarget('http://example.com/hook', false)).toMatch(/HTTPS/);
    expect(await unsafeTarget('https://127.0.0.1/hook', false)).toMatch(/interne/);
    expect(await unsafeTarget('https://[::1]/hook', false)).toMatch(/interne/);
    expect(await unsafeTarget('https://user:pw@example.com/', false)).toMatch(/identifiants/);
    expect(['10.1.2.3', '192.168.1.1', '169.254.169.254', '172.20.0.1', '100.64.0.1'].every(isPrivateAddress)).toBe(true);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
    expect(isPrivateAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateAddress('::ffff:8.8.8.8')).toBe(false);
  });
});
