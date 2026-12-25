import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { resetToken, verifyReset } from '../auth/reset.js';
import { SUPERADMIN, testApp, uniqueEmail } from './helpers.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});
afterAll(async () => {
  await app.close();
});

const register = (email: string, password = 'motdepasse-solide') =>
  app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email, password, displayName: 'Orga Test' } });

describe('santé', () => {
  it('répond avec PostGIS et l\'heure serveur', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('ok');
    expect(body.postgis).toMatch(/^3\./);
    expect(Date.parse(body.serverTime)).not.toBeNaN();
  });
});

describe('CORS', () => {
  it('le navigateur peut envoyer PATCH, PUT et DELETE depuis le front', async () => {
    for (const method of ['PATCH', 'PUT', 'DELETE']) {
      const res = await app.inject({
        method: 'OPTIONS',
        url: '/api/v1/games/x',
        headers: { origin: 'http://localhost:5173', 'access-control-request-method': method },
      });
      expect(res.headers['access-control-allow-methods']).toContain(method);
    }
  });

  it("les apps Android (https://localhost) et iPhone (capacitor://localhost) sont acceptées, un site inconnu non (D66, D67)", async () => {
    const preflight = (origin: string) =>
      app.inject({ method: 'OPTIONS', url: '/api/v1/me', headers: { origin, 'access-control-request-method': 'GET' } });
    expect((await preflight('https://localhost')).headers['access-control-allow-origin']).toBe('https://localhost');
    expect((await preflight('capacitor://localhost')).headers['access-control-allow-origin']).toBe('capacitor://localhost');
    expect((await preflight('https://exemple.invalid')).headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('requête mal formée', () => {
  it('un JSON vide est une erreur du client (400), pas du serveur', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { 'content-type': 'application/json' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
  });
});

describe('authentification orga', () => {
  it('inscription ouverte : n\'importe quel orga crée son compte', async () => {
    const res = await register(uniqueEmail());
    expect(res.statusCode).toBe(201);
    expect(res.json().account.role).toBe('orga');
    expect(res.json().token).toHaveLength(43);
  });

  it('le compte SUPERADMIN_EMAIL devient super-admin', async () => {
    const res = await register(SUPERADMIN.toUpperCase());
    expect(res.statusCode).toBe(201);
    expect(res.json().account.role).toBe('superadmin');
  });

  it('refuse un e-mail déjà pris, sans tenir compte de la casse', async () => {
    const email = uniqueEmail();
    await register(email);
    const res = await register(email.toUpperCase());
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('EMAIL_TAKEN');
  });

  it('refuse un mot de passe trop court, avec un message français', async () => {
    const res = await register(uniqueEmail(), 'court');
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
    expect(res.json().error.message).toContain('10 caractères');
  });

  it('connexion, /me, puis déconnexion révoque la session', async () => {
    const email = uniqueEmail();
    await register(email);
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: 'motdepasse-solide' },
    });
    expect(login.statusCode).toBe(200);
    const headers = { authorization: `Bearer ${login.json().token}` };

    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers });
    expect(me.statusCode).toBe(200);
    expect(me.json().email).toBe(email);

    const out = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers });
    expect(out.statusCode).toBe(204);
    const again = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers });
    expect(again.statusCode).toBe(401);
  });

  it('même réponse pour un e-mail inconnu et un mauvais mot de passe', async () => {
    const email = uniqueEmail();
    await register(email);
    const wrongPass = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password: 'faux-faux-faux' } });
    const unknown = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: uniqueEmail(), password: 'faux-faux-faux' },
    });
    expect(wrongPass.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrongPass.json()).toEqual(unknown.json());
  });

  it('refuse un jeton inventé', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { authorization: 'Bearer nimportequoi' } });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHENTICATED');
  });
});

describe('mot de passe oublié (D141)', () => {
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url: `/api/v1/auth/${url}`, remoteAddress: '10.9.8.7', payload });

  it('sans serveur d\'envoi : refus clair', async () => {
    app.mail = null;
    expect((await post('forgot-password', { email: uniqueEmail() })).json().error.code).toBe('MAIL_OFF');
  });

  it('un lien change le mot de passe une seule fois et déconnecte les appareils ; rien ne dit si l\'adresse existe', async () => {
    const sent: Array<{ to: string; text: string }> = [];
    app.mail = async (m) => void sent.push(m);
    const email = uniqueEmail();
    const session = (await register(email)).json().token;
    expect((await post('forgot-password', { email: uniqueEmail() })).statusCode).toBe(204);
    expect(sent).toHaveLength(0);
    expect((await post('forgot-password', { email })).statusCode).toBe(204);
    expect((await post('forgot-password', { email })).statusCode).toBe(204);
    expect(sent.map((m) => m.to)).toEqual([email]);

    const token = /\/console\/reset#(\S+)/.exec(sent[0]!.text)![1]!;
    const password = 'nouveau-mot-de-passe';
    expect((await post('reset-password', { token: `${token.slice(0, -2)}xx`, password })).json().error.code).toBe('RESET_INVALID');
    expect((await post('reset-password', { token, password })).statusCode).toBe(204);
    expect((await post('reset-password', { token, password: 'encore-un-autre' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { authorization: `Bearer ${session}` } })).statusCode).toBe(401);
    expect((await post('login', { email, password: 'motdepasse-solide' })).statusCode).toBe(401);
    expect((await post('login', { email, password })).statusCode).toBe(200);
  });

  it('un lien expire', () => {
    const account = { id: '11111111-1111-4111-8111-111111111111', passwordHash: 'x' };
    const token = resetToken('s', account, 0);
    expect(verifyReset('s', account, token, 59 * 60_000)).toBe(true);
    expect(verifyReset('s', account, token, 61 * 60_000)).toBe(false);
    expect(verifyReset('s', { ...account, passwordHash: 'y' }, token, 0)).toBe(false);
  });
});
