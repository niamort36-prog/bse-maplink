import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createInvite, join, newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';

let app: FastifyInstance;
let orga: Headers;
beforeAll(async () => {
  app = await testApp();
  orga = await newOrga(app);
});
afterAll(async () => app.close());

const marker = (over: object = {}) => ({
  id: crypto.randomUUID(),
  kind: 'marker',
  geometry: { type: 'Point', coordinates: [1.233, 43.634] },
  style: { iconKey: 'coordination-point', color: '#FF0000' },
  label: 'OBJ Alpha',
  shareScope: 'all',
  ...over,
});

describe('import de données cartographiques (D101)', () => {
  it('objets d\'un coup (orga seulement), invalides comptés à part ; zones importées pour une seule équipe', async () => {
    const ids = await openGameWithTeams(app, orga);
    const g = `/api/v1/games/${ids.gameId}`;
    const invite = async (teamId: string) => (await createInvite(app, orga, ids.gameId, { teamId, level: 5 })).json().token as string;
    const blue = (await join(app, await invite(ids.blueId), 'Bleu')).headers!;
    const red = (await join(app, await invite(ids.redId), 'Rouge')).headers!;

    const line = { id: crypto.randomUUID(), kind: 'line', geometry: { type: 'LineString', coordinates: [[1.23, 43.63], [1.24, 43.64]] }, style: { color: '#00FF00' }, label: 'Axe', shareScope: 'team', teamId: ids.redId };
    const bad = { ...marker(), geometry: { type: 'LineString', coordinates: [[1, 2], [3, 4]] } };
    const photo = marker({ kind: 'photo' });
    const body = { objects: [marker(), line, bad, photo] };
    expect((await app.inject({ method: 'POST', url: `${g}/objects/import`, headers: blue, payload: body })).statusCode).toBe(404);
    const res = await app.inject({ method: 'POST', url: `${g}/objects/import`, headers: orga, payload: body });
    expect(res.json()).toEqual({ created: 2, skipped: 2 });
    // Renvoyé : pas de doublon.
    await app.inject({ method: 'POST', url: `${g}/objects/import`, headers: orga, payload: body });
    const seen = async (h: Headers) => ((await app.inject({ method: 'GET', url: `${g}/objects`, headers: h })).json() as Array<{ label: string }>).map((o) => o.label).sort();
    expect(await seen(blue)).toEqual(['OBJ Alpha']);
    expect(await seen(red)).toEqual(['Axe', 'OBJ Alpha']);

    const fc = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Secteur', stroke: '#FF0000' }, geometry: { type: 'Polygon', coordinates: [[[1.23, 43.63], [1.24, 43.63], [1.24, 43.64], [1.23, 43.63]]] } }] };
    const z = await app.inject({ method: 'POST', url: `${g}/zones/import?visibility=teams&teamIds=${ids.blueId}`, headers: orga, payload: fc });
    expect(z.json()).toEqual({ created: 1, skipped: 0 });
    const zones = async (h: Headers) => ((await app.inject({ method: 'GET', url: `${g}/zones`, headers: h })).json() as Array<{ name: string }>).map((x) => x.name);
    expect(await zones(blue)).toEqual(['Secteur']);
    expect(await zones(red)).toEqual([]);
  });
});
