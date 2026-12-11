import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createInvite, join, newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';

let app: FastifyInstance;
let orga: Headers;
beforeAll(async () => {
  app = await testApp();
  orga = await newOrga(app);
});
afterAll(async () => {
  await app.close();
});

const unit = async (gameId: string, body: object) =>
  (await app.inject({ method: 'POST', url: `/api/v1/games/${gameId}/units`, headers: orga, payload: body })).json().id as string;

describe('invitations QR (§3.6)', () => {
  it('un joueur rejoint par QR, sans compte, et retrouve son profil', async () => {
    const { gameId, blueId } = await openGameWithTeams(app, orga);
    const invite = (await createInvite(app, orga, gameId, { teamId: blueId, level: 5 })).json();
    expect(invite.token).toMatch(/^[\w-]+\.[\w-]+$/);

    const preview = await app.inject({ method: 'GET', url: `/api/v1/invites/${invite.token}/preview` });
    expect(preview.json()).toMatchObject({ gameName: 'Opération Test', teamName: 'Bleus', rankLabel: 'Joueur' });

    const { res, headers } = await join(app, invite.token, 'Viper');
    expect(res.statusCode).toBe(200);
    expect(res.json().profile).toMatchObject({ nickname: 'Viper', level: 5, team: { name: 'Bleus' } });

    // Session persistante : l'app rouverte retrouve le joueur avec le même jeton.
    const me = await app.inject({ method: 'GET', url: '/api/v1/me', headers: headers! });
    expect(me.json().game.id).toBe(gameId);
  });

  it('rejette un jeton forgé ou altéré', async () => {
    const { gameId, blueId } = await openGameWithTeams(app, orga);
    const { token } = (await createInvite(app, orga, gameId, { teamId: blueId, level: 5 })).json();
    const tampered = `${token.slice(0, -2)}xx`;
    const res = await app.inject({ method: 'GET', url: `/api/v1/invites/${tampered}/preview` });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('INVITE_INVALID');
  });

  it('respecte le nombre maximal d\'utilisations', async () => {
    const { gameId, blueId } = await openGameWithTeams(app, orga);
    const { token } = (await createInvite(app, orga, gameId, { teamId: blueId, level: 5, maxUses: 2 })).json();
    const results = await Promise.all([1, 2, 3].map((n) => join(app, token, `J${n}`)));
    expect(results.filter((r) => r.res.statusCode === 200)).toHaveLength(2);
    expect(results.find((r) => r.res.statusCode !== 200)?.res.json().error.code).toBe('INVITE_EXHAUSTED');
  });

  it('refuse une invitation expirée', async () => {
    const { gameId, blueId } = await openGameWithTeams(app, orga);
    const past = new Date(Date.now() - 60_000).toISOString();
    const { token } = (await createInvite(app, orga, gameId, { teamId: blueId, level: 5, expiresAt: past })).json();
    const { res } = await join(app, token);
    expect(res.statusCode).toBe(410);
    expect(res.json().error.code).toBe('INVITE_EXPIRED');
  });

  it('une invitation révoquée ne sert plus', async () => {
    const { gameId, blueId } = await openGameWithTeams(app, orga);
    const invite = (await createInvite(app, orga, gameId, { teamId: blueId, level: 5 })).json();
    await app.inject({ method: 'POST', url: `/api/v1/invites/${invite.id}/revoke`, headers: orga });
    const { res } = await join(app, invite.token);
    expect(res.json().error.code).toBe('INVITE_REVOKED');
  });

  it('on ne rejoint pas une partie en brouillon', async () => {
    const game = (await app.inject({ method: 'POST', url: '/api/v1/games', headers: orga, payload: { name: 'Brouillon' } })).json();
    const team = (await app.inject({ method: 'POST', url: `/api/v1/games/${game.id}/teams`, headers: orga, payload: { name: 'A' } })).json();
    const { token } = (await createInvite(app, orga, game.id, { teamId: team.id, level: 5 })).json();
    const { res } = await join(app, token);
    expect(res.json().error.code).toBe('GAME_NOT_JOINABLE');
  });

  it('un orga d\'une autre partie ne peut pas y créer d\'invitation', async () => {
    const { gameId, blueId } = await openGameWithTeams(app, orga);
    const intruder = await newOrga(app);
    const res = await createInvite(app, intruder, gameId, { teamId: blueId, level: 5 });
    expect(res.statusCode).toBe(404);
  });
});

describe('chaîne hiérarchique des QR (§2)', () => {
  it('commandant → capitaine → chef de groupe → joueur, chacun dans sa branche', async () => {
    const { gameId, blueId, redId } = await openGameWithTeams(app, orga);
    const secA = await unit(gameId, { teamId: blueId, name: 'Section A', kind: 'section' });
    const a1 = await unit(gameId, { teamId: blueId, name: 'Groupe A1', parentId: secA });
    const secB = await unit(gameId, { teamId: blueId, name: 'Section B', kind: 'section' });

    const cdtInvite = (await createInvite(app, orga, gameId, { teamId: blueId, level: 2 })).json();
    const cdt = (await join(app, cdtInvite.token, 'Six')).headers!;

    // Le commandant invite un capitaine sur la section A, pas dans l'équipe adverse.
    const cptInvite = await createInvite(app, cdt, gameId, { teamId: blueId, unitId: secA, level: 3 });
    expect(cptInvite.statusCode).toBe(201);
    expect((await createInvite(app, cdt, gameId, { teamId: redId, level: 5 })).json().error.code).toBe('INVITE_FORBIDDEN');
    const cpt = (await join(app, cptInvite.json().token, 'Alpha6')).headers!;

    // Le capitaine ne sort pas de sa section, n'invite pas à son grade.
    expect((await createInvite(app, cpt, gameId, { teamId: blueId, unitId: a1, level: 4 })).statusCode).toBe(201);
    expect((await createInvite(app, cpt, gameId, { teamId: blueId, unitId: secB, level: 4 })).statusCode).toBe(403);
    expect((await createInvite(app, cpt, gameId, { teamId: blueId, unitId: secA, level: 3 })).statusCode).toBe(403);

    // Il ne voit que ses propres invitations.
    const mine = (await app.inject({ method: 'GET', url: `/api/v1/games/${gameId}/invites`, headers: cpt })).json();
    expect(mine).toHaveLength(1);

    // Un simple joueur n'invite personne ; un membre ne fabrique pas d'orga.
    const player = (await join(app, (await createInvite(app, orga, gameId, { teamId: blueId, unitId: a1, level: 5 })).json().token)).headers!;
    expect((await createInvite(app, player, gameId, { teamId: blueId, unitId: a1, level: 5 })).statusCode).toBe(403);
    expect((await createInvite(app, cdt, gameId, { level: 1 })).statusCode).toBe(403);
  });

  it('une invitation orga ajoute un co-orga connecté', async () => {
    const { gameId } = await openGameWithTeams(app, orga);
    const { token } = (await createInvite(app, orga, gameId, { level: 1 })).json();
    const coOrga = await newOrga(app);

    const anonymous = await app.inject({ method: 'POST', url: `/api/v1/invites/${token}/accept`, payload: {} });
    expect(anonymous.statusCode).toBe(401);

    const res = await app.inject({ method: 'POST', url: `/api/v1/invites/${token}/accept`, headers: coOrga, payload: {} });
    expect(res.json()).toEqual({ kind: 'orga', gameId });
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${gameId}`, headers: coOrga })).statusCode).toBe(200);
  });

  it('un joueur n\'accède pas aux routes orga ni aux unités d\'une autre équipe', async () => {
    const { gameId, blueId, redId } = await openGameWithTeams(app, orga);
    await unit(gameId, { teamId: redId, name: 'Rouge 1' });
    const player = (await join(app, (await createInvite(app, orga, gameId, { teamId: blueId, level: 5 })).json().token)).headers!;
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${gameId}/members`, headers: player })).statusCode).toBe(403);
    const visible = (await app.inject({ method: 'GET', url: `/api/v1/games/${gameId}/units`, headers: player })).json();
    expect(visible).toEqual([]);
  });
});

describe('briefing : tout le monde scanne en même temps', () => {
  it('30 joueurs derrière la même adresse IP rejoignent avec le même QR', async () => {
    const { gameId, blueId } = await openGameWithTeams(app, orga);
    const token = (await createInvite(app, orga, gameId, { teamId: blueId, level: 5, maxUses: 100 })).json().token;
    const results = [];
    for (let i = 0; i < 30; i++) {
      await app.inject({ method: 'GET', url: `/api/v1/invites/${token}/preview` });
      results.push((await join(app, token, `Joueur ${i}`)).res.statusCode);
    }
    expect(results.every((code) => code === 200)).toBe(true);
  });
});
