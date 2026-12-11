import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io as connect } from 'socket.io-client';
import { testApp, uniqueEmail } from './helpers.js';

let app: FastifyInstance;
let base: string;
beforeAll(async () => {
  app = await testApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('adresse inattendue');
  base = `http://127.0.0.1:${addr.port}`;
});
afterAll(async () => {
  await app.close();
});

const attempt = (token?: string) =>
  new Promise<'connected' | string>((resolve) => {
    const socket = connect(base, { path: '/realtime', auth: token ? { token } : {}, transports: ['websocket'] });
    socket.on('hello', () => {
      socket.close();
      resolve('connected');
    });
    socket.on('connect_error', (err) => {
      socket.close();
      resolve(err.message);
    });
  });

describe('temps réel', () => {
  it('refuse une connexion sans jeton', async () => {
    expect(await attempt()).toBe('UNAUTHENTICATED');
  });

  it('accepte une session valide et donne l\'heure serveur', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: uniqueEmail(), password: 'motdepasse-solide', displayName: 'Orga' },
    });
    expect(await attempt(res.json().token)).toBe('connected');
  });
});
