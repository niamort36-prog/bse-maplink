import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { REMOVED_MESSAGE_BODY } from '@bse/shared';
import { createInvite, join, newOrga, openGameWithTeams, testApp, uniqueEmail, type Headers } from './helpers.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});
afterAll(async () => app.close());

const api = (method: 'GET' | 'POST' | 'DELETE' | 'PATCH', url: string, headers?: Headers, payload?: object) =>
  app.inject({ method, url: `/api/v1${url}`, headers, payload });

async function scenario() {
  const orga = await newOrga(app);
  const ids = await openGameWithTeams(app, orga);
  const player = async (teamId: string, name: string) => (await join(app, (await createInvite(app, orga, ids.gameId, { teamId, level: 5 })).json().token, name)).headers!;
  return { orga, ...ids, a: await player(ids.blueId, 'Alpha'), b: await player(ids.blueId, 'Bravo'), r: await player(ids.redId, 'Rouge') };
}

describe('filtre des mots injurieux (D108)', () => {
  it('masque les insultes du chat, des marqueurs et des pseudos', async () => {
    const s = await scenario();
    const msg = (await api('POST', `/games/${s.gameId}/messages`, s.a, { id: randomUUID(), channel: 'team', body: 'Bande de connards au nord' })).json();
    expect(msg.body).toBe('Bande de c******* au nord');
    const obj = (await api('POST', `/games/${s.gameId}/objects`, s.a, { id: randomUUID(), kind: 'marker', geometry: { type: 'Point', coordinates: [2.4, 47.08] }, style: { iconKey: 'infantry', affiliation: 'hostile' }, label: 'Salope' })).json();
    expect(obj.label).toBe('S*****');
    const token = (await createInvite(app, s.orga, s.gameId, { teamId: s.blueId, level: 5 })).json().token;
    expect((await join(app, token, 'Fuck')).res.json().profile.nickname).toBe('F***');
  });
});

describe('signalements (règle Apple 1.2, D108)', () => {
  it('un joueur signale un message qu\'il voit ; l\'orga le retire et le texte est remplacé', async () => {
    const s = await scenario();
    const msg = (await api('POST', `/games/${s.gameId}/messages`, s.a, { id: randomUUID(), channel: 'team', body: 'Message à signaler' })).json();
    // L'équipe adverse ne le voit pas : elle ne peut pas le signaler.
    expect((await api('POST', `/games/${s.gameId}/reports`, s.r, { kind: 'message', targetId: msg.id, reason: 'harassment' })).statusCode).toBe(404);
    // Ni l'auteur lui-même.
    expect((await api('POST', `/games/${s.gameId}/reports`, s.a, { kind: 'message', targetId: msg.id, reason: 'harassment' })).statusCode).toBe(400);
    const rep = await api('POST', `/games/${s.gameId}/reports`, s.b, { kind: 'message', targetId: msg.id, reason: 'harassment', comment: 'Insultant' });
    expect(rep.statusCode).toBe(201);
    expect(rep.json()).toMatchObject({ excerpt: 'Message à signaler', reporterName: 'Bravo', targetName: 'Alpha', resolvedAt: null });

    // Liste : orga seulement.
    expect((await api('GET', `/games/${s.gameId}/reports`, s.b)).statusCode).toBe(404);
    const list = (await api('GET', `/games/${s.gameId}/reports`, s.orga)).json();
    expect(list).toHaveLength(1);

    const done = (await api('POST', `/games/${s.gameId}/reports/${rep.json().id}/resolve`, s.orga, { action: 'removed' })).json();
    expect(done).toMatchObject({ action: 'removed' });
    expect(done.resolvedAt).not.toBeNull();
    const after = (await api('GET', `/games/${s.gameId}/messages`, s.b)).json() as Array<{ id: string; body: string }>;
    expect(after.find((m) => m.id === msg.id)?.body).toBe(REMOVED_MESSAGE_BODY);
  });

  it('signaler un joueur, puis l\'orga le retire de la partie', async () => {
    const s = await scenario();
    const me = (await api('GET', '/me', s.a)).json();
    const rep = (await api('POST', `/games/${s.gameId}/reports`, s.b, { kind: 'player', targetId: me.membershipId, reason: 'harassment' })).json();
    expect(rep.targetName).toBe('Alpha');
    await api('POST', `/games/${s.gameId}/reports/${rep.id}/resolve`, s.orga, { action: 'player_removed' });
    expect((await api('GET', '/me', s.a)).statusCode).toBe(401);
  });
});

describe('suppression du compte orga (règle Apple 5.1.1(v), D108)', () => {
  it('exige le mot de passe, efface ses parties seul orga, garde celles partagées', async () => {
    const email = uniqueEmail();
    const reg = (await api('POST', '/auth/register', undefined, { email, password: 'motdepasse-solide', displayName: 'Partant' })).json();
    const h = { authorization: `Bearer ${reg.token}` };
    const solo = (await api('POST', '/games', h, { name: 'Partie seule' })).json().id as string;
    const shared = (await api('POST', '/games', h, { name: 'Partie partagée' })).json().id as string;
    const other = await newOrga(app);
    const coToken = (await createInvite(app, h, shared, { level: 1 })).json().token;
    expect((await api('POST', `/invites/${coToken}/accept`, other, {})).statusCode).toBe(200);

    expect((await api('DELETE', '/auth/me', h, { password: 'mauvais' })).statusCode).toBe(401);
    expect((await api('DELETE', '/auth/me', h, { password: 'motdepasse-solide' })).statusCode).toBe(204);

    expect((await api('GET', '/auth/me', h)).statusCode).toBe(401);
    expect((await api('POST', '/auth/login', undefined, { email, password: 'motdepasse-solide' })).statusCode).toBe(401);
    const left = ((await api('GET', '/games', other)).json() as Array<{ id: string }>).map((g) => g.id);
    expect(left).toContain(shared);
    expect(left).not.toContain(solo);
    // Le même e-mail peut resservir.
    expect((await api('POST', '/auth/register', undefined, { email, password: 'motdepasse-solide', displayName: 'Revenu' })).statusCode).toBe(201);
  });
});
