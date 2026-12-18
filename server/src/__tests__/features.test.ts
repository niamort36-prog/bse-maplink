import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io as connect } from 'socket.io-client';
import { createInvite, join, newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';

let app: FastifyInstance;
let base: string;
let orga: Headers;

beforeAll(async () => {
  app = await testApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('adresse inattendue');
  base = `http://127.0.0.1:${addr.port}`;
  orga = await newOrga(app);
});
afterAll(async () => {
  await app.close();
});

const marker = () => ({ id: randomUUID(), kind: 'marker', geometry: { type: 'Point', coordinates: [2.35, 48.85] }, style: { iconKey: 'infantry' }, shareScope: 'team' });

describe('profils d\'options (D95)', () => {
  it('outils retirés : enregistrés, diffusés en direct, marqueurs refusés aux joueurs mais pas à l\'orga', async () => {
    const ids = await openGameWithTeams(app, orga);
    const token = (await createInvite(app, orga, ids.gameId, { teamId: ids.blueId, level: 5 })).json().token;
    const player = (await join(app, token, 'Bleu')).headers!;
    const received: Array<{ event: string; data: any }> = [];
    const socket = connect(base, { path: '/realtime', auth: { token: player.authorization.slice(7) }, transports: ['websocket'] });
    socket.onAny((event, data) => received.push({ event, data }));
    await new Promise<void>((resolve) => socket.on('hello', () => resolve()));
    try {
      const objects = `/api/v1/games/${ids.gameId}/objects`;
      expect((await app.inject({ method: 'POST', url: objects, headers: player, payload: marker() })).statusCode).toBe(200);

      const patched = await app.inject({ method: 'PATCH', url: `/api/v1/games/${ids.gameId}`, headers: orga, payload: { disabledFeatures: ['markers', 'grid', 'grid'] } });
      expect(patched.json().disabledFeatures).toEqual(['markers', 'grid']);
      await new Promise((r) => setTimeout(r, 300));
      expect(received.filter((r) => r.event === 'game:features').map((r) => r.data)).toEqual([{ disabledFeatures: ['markers', 'grid'] }]);

      const refused = await app.inject({ method: 'POST', url: objects, headers: player, payload: marker() });
      expect(refused.statusCode).toBe(403);
      expect((await app.inject({ method: 'POST', url: objects, headers: orga, payload: { ...marker(), teamId: ids.blueId } })).statusCode).toBe(200);
      // Une option inconnue est refusée.
      expect((await app.inject({ method: 'PATCH', url: `/api/v1/games/${ids.gameId}`, headers: orga, payload: { disabledFeatures: ['vol'] } })).statusCode).toBe(400);
    } finally {
      socket.close();
    }
  });
});
