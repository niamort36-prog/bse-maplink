import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';

let app: FastifyInstance;
let orga: Headers;
let other: Headers;

beforeAll(async () => {
  app = await testApp();
  orga = await newOrga(app);
  other = await newOrga(app);
});
afterAll(async () => {
  await app.close();
});

const square = (x: number) => ({ type: 'Polygon', coordinates: [[[x, 48], [x + 0.01, 48], [x + 0.01, 48.01], [x, 48.01], [x, 48]]] });

describe('terrains enregistrés (D96)', () => {
  it('enregistre une partie puis la recharge dans un brouillon, identifiants réécrits partout', async () => {
    const src = await openGameWithTeams(app, orga);
    const g = `/api/v1/games/${src.gameId}`;
    const alpha = (await app.inject({ method: 'POST', url: `${g}/units`, headers: orga, payload: { teamId: src.blueId, name: 'Alpha', parentId: null, kind: 'squad' } })).json().id;
    await app.inject({ method: 'POST', url: `${g}/units`, headers: orga, payload: { teamId: src.blueId, name: 'Alpha 1', parentId: alpha, kind: 'team' } });
    const base = (await app.inject({ method: 'POST', url: `${g}/zones`, headers: orga, payload: { name: 'Base', shape: 'polygon', geometry: square(2.3) } })).json().id;
    const sector = (await app.inject({ method: 'POST', url: `${g}/zones`, headers: orga, payload: { name: 'Village', shape: 'polygon', geometry: square(2.32), visibility: { teamIds: [src.redId] } } })).json().id;
    const f1 = (await app.inject({ method: 'POST', url: `${g}/flags`, headers: orga, payload: { name: 'Pont', position: [2.31, 48.005] } })).json().id;
    const f2 = await app.inject({ method: 'POST', url: `${g}/flags`, headers: orga, payload: { name: 'Église', position: [2.32, 48.005], prerequisites: { flagIds: [f1], mode: 'all' } } });
    expect(f2.statusCode).toBe(201);
    await app.inject({ method: 'POST', url: `${g}/objects`, headers: orga, payload: { id: randomUUID(), kind: 'marker', geometry: { type: 'Point', coordinates: [2.3, 48] }, style: { iconKey: 'infantry' }, shareScope: 'team', teamId: src.redId, label: 'PC rouge' } });
    const patched = await app.inject({ method: 'PATCH', url: g, headers: orga, payload: { modes: ['rush'], rushRules: { attackerTeamId: src.blueId, baseZoneId: base, sectors: [{ zoneId: sector }], frontZoneId: base }, disabledFeatures: ['grid'], bounds: square(2.29) } });
    expect(patched.statusCode).toBe(200);

    const saved = await app.inject({ method: 'POST', url: `${g}/terrains`, headers: orga, payload: { name: 'Bois de la Garenne' } });
    expect(saved.statusCode).toBe(201);
    expect(saved.json()).toMatchObject({ name: 'Bois de la Garenne', teams: ['Bleus', 'Rouges'], counts: { objects: 1, zones: 2, flags: 2, units: 2 }, modes: ['rush'] });
    const terrainId = saved.json().id;
    // Au compte de l'orga seulement.
    expect((await app.inject({ method: 'GET', url: '/api/v1/terrains', headers: other })).json()).toEqual([]);
    expect((await app.inject({ method: 'GET', url: `/api/v1/terrains/${terrainId}`, headers: other })).statusCode).toBe(404);

    // Une partie ouverte refuse ; un brouillon (avec déjà « Bleus ») l'accepte.
    expect((await app.inject({ method: 'POST', url: `${g}/terrain`, headers: orga, payload: { terrainId } })).statusCode).toBe(409);
    const dst = (await app.inject({ method: 'POST', url: '/api/v1/games', headers: orga, payload: { name: 'Revanche' } })).json().id as string;
    const d = `/api/v1/games/${dst}`;
    const blue2 = (await app.inject({ method: 'POST', url: `${d}/teams`, headers: orga, payload: { name: 'bleus', color: '#111111' } })).json().id;
    const applied = await app.inject({ method: 'POST', url: `${d}/terrain`, headers: orga, payload: { terrainId } });
    expect(applied.json()).toEqual({ teams: 1, units: 2, objects: 1, zones: 2, overlays: 0, flags: 2, skipped: [] });

    const game = (await app.inject({ method: 'GET', url: d, headers: orga })).json();
    const zones = (await app.inject({ method: 'GET', url: `${d}/zones`, headers: orga })).json() as Array<{ id: string; name: string; visibility: { teamIds?: string[] } }>;
    const teams = (await app.inject({ method: 'GET', url: `${d}/teams`, headers: orga })).json() as Array<{ id: string; name: string }>;
    const red2 = teams.find((t) => t.name === 'Rouges')!.id;
    expect(teams.map((t) => t.id)).toContain(blue2);
    expect(game.rushRules).toMatchObject({ attackerTeamId: blue2, baseZoneId: zones.find((z) => z.name === 'Base')!.id, frontZoneId: zones.find((z) => z.name === 'Base')!.id, sectors: [{ zoneId: zones.find((z) => z.name === 'Village')!.id }] });
    expect(game.modes).toEqual(['rush']);
    expect(game.disabledFeatures).toEqual(['grid']);
    expect(game.bounds).not.toBeNull();
    expect(zones.find((z) => z.name === 'Village')!.visibility.teamIds).toEqual([red2]);
    const flags = (await app.inject({ method: 'GET', url: `${d}/flags`, headers: orga })).json() as Array<{ id: string; name: string; prerequisites: { flagIds: string[] } }>;
    expect(flags.find((f) => f.name === 'Église')!.prerequisites.flagIds).toEqual([flags.find((f) => f.name === 'Pont')!.id]);
    const objects = (await app.inject({ method: 'GET', url: `${d}/objects`, headers: orga })).json() as Array<{ label: string; teamId: string }>;
    expect(objects).toEqual([expect.objectContaining({ label: 'PC rouge', teamId: red2 })]);

    // Export puis import (un autre orga), puis suppression.
    const exported = (await app.inject({ method: 'GET', url: `/api/v1/terrains/${terrainId}`, headers: orga })).json();
    const imported = await app.inject({ method: 'POST', url: '/api/v1/terrains', headers: other, payload: { name: 'Copie', data: exported.data } });
    expect(imported.statusCode).toBe(201);
    expect((await app.inject({ method: 'POST', url: '/api/v1/terrains', headers: other, payload: { name: 'Faux', data: { version: 2 } } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/terrains/${terrainId}`, headers: orga })).statusCode).toBe(204);
  });
});
