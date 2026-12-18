import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { strFromU8, unzipSync } from 'fflate';
import { createInvite, join, newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';
import { apiKey, superadmin } from './helpers-admin.js';

let app: FastifyInstance;
let orga: Headers;

beforeAll(async () => {
  app = await testApp();
  orga = await newOrga(app);
});
afterAll(() => app.close());

async function scenario() {
  const s = await openGameWithTeams(app, orga);
  await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/status`, headers: orga, payload: { status: 'running' } });
  const player = (await join(app, (await createInvite(app, orga, s.gameId, { teamId: s.blueId, level: 5 })).json().token, 'Falcon')).headers!;
  await app.inject({ method: 'POST', url: '/api/v1/me/position', headers: player, payload: { lon: 2.25, lat: 47.28 } });
  await new Promise((r) => setTimeout(r, 1100));
  await app.inject({ method: 'POST', url: '/api/v1/me/position', headers: player, payload: { lon: 2.2501, lat: 47.2801 } });
  await app.inject({
    method: 'POST',
    url: `/api/v1/games/${s.gameId}/zones`,
    headers: orga,
    payload: { name: 'Village', shape: 'circle', type: 'objective', geometry: { type: 'Point', coordinates: [2.25, 47.28] }, style: { radius: 80 } },
  });
  return { ...s, player };
}

describe('exports (§10)', () => {
  it('GeoJSON : zones, positions et traces ; GPX, KML et CoT en XML', async () => {
    const s = await scenario();
    const geo = await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/export/geojson?layers=zones,members,tracks`, headers: orga });
    expect(geo.headers['content-type']).toContain('application/geo+json');
    expect(geo.headers['content-disposition']).toContain('attachment');
    const layers = geo.json().features.map((f: { properties: Record<string, string> }) => f.properties['bse:layer']);
    expect(layers).toEqual(['zone', 'member', 'track']);

    const gpx = await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/export/gpx`, headers: orga });
    expect(gpx.body.startsWith('<?xml')).toBe(true);
    expect(gpx.body.match(/<trkpt /g)).toHaveLength(2);
    const kml = await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/export/kml`, headers: orga });
    expect(kml.body).toContain('<name>Village</name>');
    const cot = await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/export/cot?perspective=${s.blueId}`, headers: orga });
    expect(cot.body).toContain('type="a-f-G-U-C"');
    expect(cot.body).toContain('callsign="Falcon"');
  });

  it('KMZ (D102) : la carte (zones, marqueurs, dessins) et les images superposées dans l\'archive', async () => {
    const s = await scenario();
    const g = `/api/v1/games/${s.gameId}`;
    await app.inject({ method: 'POST', url: `${g}/objects`, headers: orga, payload: { id: crypto.randomUUID(), kind: 'marker', geometry: { type: 'Point', coordinates: [2.251, 47.281] }, style: { iconKey: 'sniper', affiliation: 'hostile' }, label: 'Tireur', shareScope: 'all' } });
    const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    await app.inject({ method: 'POST', url: `${g}/overlays`, headers: orga, payload: { id: crypto.randomUUID(), name: 'Plan', image: PNG, imageWidth: 10, imageHeight: 10, placement: { center: [2.25, 47.28], widthM: 40 } } });
    const res = await app.inject({ method: 'GET', url: `${g}/export/kmz`, headers: orga });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/vnd.google-earth.kmz');
    expect(res.headers['content-disposition']).toContain('.kmz');
    const files = unzipSync(new Uint8Array(res.rawPayload));
    const kml = strFromU8(files['doc.kml']!);
    expect(kml).toContain('<name>Village</name>');
    expect(kml).toContain('<Data name="bse:icon"><value>sniper</value></Data>');
    const href = /<href>([^<]+)<\/href>/.exec(kml)![1]!;
    expect(Buffer.from(files[href]!).toString('base64')).toBe(PNG);
    // Couches au choix ; réservé à l'orga.
    const only = unzipSync(new Uint8Array((await app.inject({ method: 'GET', url: `${g}/export/kmz?layers=zones`, headers: orga })).rawPayload));
    expect(Object.keys(only)).toEqual(['doc.kml']);
    expect(strFromU8(only['doc.kml']!)).not.toContain('Tireur');
    expect((await app.inject({ method: 'GET', url: `${g}/export/kmz`, headers: s.player })).statusCode).toBe(404);
  });

  it('réservé à l\'orga ; une clé API a besoin de « export:read »', async () => {
    const s = await scenario();
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/export/geojson`, headers: s.player })).statusCode).toBe(404);
    const admin = await superadmin(app);
    const email = (await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: orga })).json().email;
    const reader = await apiKey(app, admin, { name: 'SIG', ownerEmail: email, scopes: ['export:read'] });
    const other = await apiKey(app, admin, { name: 'Autre', ownerEmail: email, scopes: ['games:read'] });
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/export/gpx`, headers: reader.headers })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/export/gpx`, headers: other.headers })).statusCode).toBe(403);
  });
});

describe('import GeoJSON (§10)', () => {
  it('crée les zones, compte ce qui est ignoré', async () => {
    const s = await openGameWithTeams(app, orga);
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/games/${s.gameId}/zones/import`,
      headers: orga,
      payload: {
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[2, 47], [2.01, 47], [2.01, 47.01], [2, 47]]] }, properties: { name: 'Base bleue', stroke: '#2255ff' } },
          { type: 'Feature', geometry: { type: 'Point', coordinates: [2, 47] }, properties: {} },
        ],
      },
    });
    expect(res.json()).toEqual({ created: 1, skipped: 1 });
    const zones = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/zones`, headers: orga })).json();
    expect(zones.map((z: { name: string; style: { color: string } }) => [z.name, z.style.color])).toEqual([['Base bleue', '#2255ff']]);
  });
});

describe('références externes (§10)', () => {
  it('posées sur partie, équipe et joueur, relues, limitées à la partie', async () => {
    const s = await openGameWithTeams(app, orga);
    const player = (await join(app, (await createInvite(app, orga, s.gameId, { teamId: s.blueId, level: 5 })).json().token, 'Radio')).headers!;
    const me = (await app.inject({ method: 'GET', url: '/api/v1/me', headers: player })).json();
    const put = (entity: string, id: string, refs: object) => app.inject({ method: 'PUT', url: `/api/v1/games/${s.gameId}/external-refs/${entity}/${id}`, headers: orga, payload: refs });
    expect((await put('game', s.gameId, { discord: '1234' })).statusCode).toBe(200);
    expect((await put('team', s.blueId, { meshtastic: 'canal-2' })).statusCode).toBe(200);
    expect((await put('member', me.membershipId, { meshtastic: '!a1b2c3d4' })).statusCode).toBe(200);
    expect((await put('unit', s.blueId, { x: 'y' })).statusCode).toBe(404); // pas une unité
    expect((await put('team', s.blueId, { 'clé invalide !': 'x' })).statusCode).toBe(400);
    const other = await openGameWithTeams(app, orga);
    expect((await put('team', other.blueId, { x: 'y' })).statusCode).toBe(404); // équipe d'une autre partie

    const list = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/external-refs`, headers: orga })).json();
    expect(list).toEqual([
      { entity: 'game', id: s.gameId, refs: { discord: '1234' } },
      { entity: 'team', id: s.blueId, refs: { meshtastic: 'canal-2' } },
      { entity: 'member', id: me.membershipId, refs: { meshtastic: '!a1b2c3d4' } },
    ]);
  });
});
