import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createInvite, join, newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';

let app: FastifyInstance;
let orga: Headers;
beforeAll(async () => {
  app = await testApp();
  orga = await newOrga(app);
  // Fausse base BSE Médical : jamais la vraie en test.
  app.medic.fetchMedic = async (path) => {
    if (path.startsWith('parties/DOWN/')) throw new Error('réseau coupé');
    if (!path.startsWith('parties/TM32-CHENE/')) return null;
    if (path.endsWith('/meta.json')) return { nom: 'Chêne Noir', hoteUid: 'x', close: false };
    return [
      { id: 'blue', name: 'Bleu', color: '#1976d2' },
      { id: 'red', name: 'Rouge', color: '#d32f2f' },
      { id: 'orga', name: 'Orga', color: '#000' },
    ];
  };
});
afterAll(async () => app.close());

describe('connecteur BSE Médical (D103)', () => {
  it('partie lue pour le rattachement, bouton aux seules équipes rattachées, tirage journalisé une fois avec la position', async () => {
    const ids = await openGameWithTeams(app, orga);
    const g = `/api/v1/games/${ids.gameId}`;
    const game = await app.inject({ method: 'GET', url: `${g}/medic-link/game?code=TM32-CHENE`, headers: orga });
    expect(game.json()).toEqual({ code: 'TM32-CHENE', name: 'Chêne Noir', closed: false, teams: [{ id: 'blue', name: 'Bleu', color: '#1976d2' }, { id: 'red', name: 'Rouge', color: '#d32f2f' }] });
    expect((await app.inject({ method: 'GET', url: `${g}/medic-link/game?code=TM32-AUTRE`, headers: orga })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `${g}/medic-link/game?code=DOWN`, headers: orga })).json().error.code).toBe('UPSTREAM');

    const invite = async (teamId: string) => (await createInvite(app, orga, ids.gameId, { teamId, level: 5 })).json().token as string;
    const blue = (await join(app, await invite(ids.blueId), 'Viper')).headers!;
    const red = (await join(app, await invite(ids.redId), 'Cobra')).headers!;
    expect((await app.inject({ method: 'GET', url: `${g}/medic-link/game?code=TM32-CHENE`, headers: blue })).statusCode).toBe(404);

    const bad = await app.inject({ method: 'PATCH', url: g, headers: orga, payload: { medicLink: { enabled: true, code: 'TM32-CHENE', teams: { [crypto.randomUUID()]: 'blue' } } } });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({ method: 'PATCH', url: g, headers: orga, payload: { medicLink: { enabled: true, code: 'TM32-CHENE', teams: { [ids.blueId]: 'blue' } } } });
    expect(ok.json().medicLink).toEqual({ enabled: true, code: 'TM32-CHENE', teams: { [ids.blueId]: 'blue' }, showWhileTreating: false });

    expect((await app.inject({ method: 'GET', url: `${g}/medic`, headers: blue })).json()).toMatchObject({ enabled: true, code: 'TM32-CHENE', medicTeamId: 'blue' });
    expect((await app.inject({ method: 'GET', url: `${g}/medic`, headers: red })).json()).toMatchObject({ enabled: false, medicTeamId: null });

    await app.inject({ method: 'POST', url: `${g}/status`, headers: orga, payload: { status: 'running' } });
    await app.inject({ method: 'POST', url: '/api/v1/me/position', headers: blue, payload: { lon: 1.233, lat: 43.634 } });
    const draw = { id: crypto.randomUUID(), card: 'Plaie au bras', severity: 'Légère', source: 'bille' };
    expect((await app.inject({ method: 'POST', url: `${g}/medic/draws`, headers: blue, payload: draw })).json()).toEqual({ recorded: true });
    expect((await app.inject({ method: 'POST', url: `${g}/medic/draws`, headers: blue, payload: draw })).json()).toEqual({ recorded: false });
    // Deux envois simultanés du même tirage (reconnexion) : un seul noté.
    const twin = { ...draw, id: crypto.randomUUID() };
    const both = await Promise.all([0, 1].map(() => app.inject({ method: 'POST', url: `${g}/medic/draws`, headers: blue, payload: twin })));
    expect(both.map((r) => r.json().recorded).sort()).toEqual([false, true]);
    expect((await app.inject({ method: 'POST', url: `${g}/medic/draws`, headers: red, payload: { ...draw, id: crypto.randomUUID() } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `${g}/medic/draws`, headers: orga, payload: draw })).statusCode).toBe(403);

    // Croix pendant le soin : seulement si l'orga l'a choisi, vue de l'équipe et des orgas, retirée au retour.
    const mate = (await join(app, await invite(ids.blueId), 'Falcon')).headers!;
    const treating = async (h: Headers) => (await app.inject({ method: 'GET', url: `${g}/medic`, headers: h })).json().treating as string[];
    const vid = (await app.inject({ method: 'GET', url: '/api/v1/me', headers: blue })).json().membershipId as string;
    await app.inject({ method: 'POST', url: `${g}/medic/treating`, headers: blue, payload: { active: true } });
    expect(await treating(orga)).toEqual([]);
    await app.inject({ method: 'PATCH', url: g, headers: orga, payload: { medicLink: { enabled: true, code: 'TM32-CHENE', teams: { [ids.blueId]: 'blue' }, showWhileTreating: true } } });
    expect((await app.inject({ method: 'POST', url: `${g}/medic/treating`, headers: blue, payload: { active: true } })).statusCode).toBe(204);
    await app.inject({ method: 'POST', url: `${g}/medic/treating`, headers: red, payload: { active: true } });
    expect(await treating(orga)).toEqual([vid]);
    expect(await treating(mate)).toEqual([vid]);
    expect(await treating(red)).toEqual([]);
    await app.inject({ method: 'POST', url: `${g}/medic/draws`, headers: blue, payload: { ...draw, id: crypto.randomUUID() } });
    expect(await treating(orga)).toEqual([]);

    const journal = (await app.inject({ method: 'GET', url: `${g}/journal`, headers: orga })).json() as Array<{ type: string; payload: Record<string, unknown> }>;
    const draws = journal.filter((e) => e.type === 'medic_draw');
    expect(draws).toHaveLength(3);
    expect(draws[0]!.payload).toMatchObject({ name: 'Viper', teamId: ids.blueId, card: 'Plaie au bras', severity: 'Légère', source: 'bille', position: [1.233, 43.634] });
  });
});
