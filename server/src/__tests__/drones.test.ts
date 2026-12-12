import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { connectAsync } from 'mqtt';
import { djiOsdPosition } from '@bse/shared';
import { createInvite, join, newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';
import { startDroneMqtt } from '../drones/mqtt.js';
import { isPrivateIp } from '../drones/routes.js';

let app: FastifyInstance;
let orga: Headers;
let stopMqtt: () => Promise<void>;
const MQTT_PORT = 18830 + Math.floor(Math.random() * 100);

beforeAll(async () => {
  app = await testApp();
  orga = await newOrga(app);
  stopMqtt = await startDroneMqtt(app, MQTT_PORT);
});
afterAll(async () => {
  await stopMqtt();
  await app.close();
});

const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));

async function scenario() {
  const ids = await openGameWithTeams(app, orga);
  const member = async (teamId: string, nickname: string) => {
    const token = (await createInvite(app, orga, ids.gameId, { teamId, level: 5 })).json().token;
    return (await join(app, token, nickname)).headers!;
  };
  return { ...ids, pilot: await member(ids.blueId, 'Pilote'), mate: await member(ids.blueId, 'Equipier'), red: await member(ids.redId, 'Rouge') };
}

describe('drones (D65)', () => {
  it('le pilote relie un drone : son équipe le voit, l\'ennemi non, et seul le pilote a le lien RTMP', async () => {
    const s = await scenario();
    const res = await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/drones`, headers: s.pilot, payload: { name: 'Faucon 1', brand: 'dji' } });
    expect(res.statusCode).toBe(200);
    const drone = res.json();
    expect(drone).toMatchObject({ name: 'Faucon 1', brand: 'dji', ownerName: 'Pilote', position: null, videoLive: false, linked: false });
    expect(JSON.stringify(drone)).not.toContain('stream');

    const mine = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/drones`, headers: s.mate })).json();
    expect(mine.map((d: { id: string }) => d.id)).toEqual([drone.id]);
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/drones`, headers: s.red })).json()).toEqual([]);
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/drones`, headers: orga })).json()).toHaveLength(1);

    const setup = await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/drones/${drone.id}/setup`, headers: s.pilot });
    expect(setup.statusCode).toBe(200);
    expect(setup.json().rtmpUrl).toMatch(/^rtmp:\/\/.+:1935\/live\/[\w-]{20,}$/);
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/drones/${drone.id}/setup`, headers: s.mate })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/drones/${drone.id}/setup`, headers: s.red })).statusCode).toBe(404);
  });

  it('MediaMTX : diffusion acceptée sur la bonne clé seulement ; lecture réservée au réseau interne', async () => {
    const s = await scenario();
    const drone = (await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/drones`, headers: s.pilot, payload: { name: 'Anafi', brand: 'parrot' } })).json();
    const { streamKey } = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/drones/${drone.id}/setup`, headers: s.pilot })).json();
    const auth = (body: object) => app.inject({ method: 'POST', url: '/api/v1/media/auth', payload: body });
    expect((await auth({ action: 'publish', path: `live/${streamKey}`, ip: '203.0.113.9' })).statusCode).toBe(200);
    expect((await auth({ action: 'publish', path: 'live/devine-ma-cle-1234', ip: '203.0.113.9' })).statusCode).toBe(401);
    expect((await auth({ action: 'read', path: `live/${streamKey}`, ip: '203.0.113.9' })).statusCode).toBe(401);
    expect((await auth({ action: 'read', path: `live/${streamKey}`, ip: '172.18.0.4' })).statusCode).toBe(200);
    // Partie terminée : plus de diffusion.
    for (const status of ['running', 'ended']) await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/status`, headers: orga, payload: { status } });
    expect((await auth({ action: 'publish', path: `live/${streamKey}`, ip: '203.0.113.9' })).statusCode).toBe(401);
  });

  it('jeton vidéo : l\'équipe en obtient un, l\'ennemi non, un jeton modifié est refusé', async () => {
    const s = await scenario();
    const drone = (await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/drones`, headers: s.pilot, payload: { name: 'Cam', brand: 'other' } })).json();
    const v = await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/drones/${drone.id}/video`, headers: s.mate });
    expect(v.statusCode).toBe(200);
    const url: string = v.json().hlsUrl;
    expect(url).toMatch(/^\/api\/v1\/video\/.+\/index\.m3u8$/);
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/drones/${drone.id}/video`, headers: s.red })).statusCode).toBe(404);
    const forged = url.replace(/\.([\w-]+)\/index/, '.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/index');
    expect((await app.inject({ method: 'GET', url: forged })).statusCode).toBe(403);
    // Jeton valide, mais pas de MediaMTX en test : passerelle en erreur, pas d'accès refusé.
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(502);
    expect((await app.inject({ method: 'GET', url: url.replace('index.m3u8', '../secret') })).statusCode).toBe(404);
  });

  it('appairage DJI Pilot 2 : code à usage unique, puis la position MQTT arrive à l\'équipe', async () => {
    const s = await scenario();
    const drone = (await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/drones`, headers: s.pilot, payload: { name: 'Mavic 3T', brand: 'dji' } })).json();
    expect((await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/drones/${drone.id}/pair-code`, headers: s.mate })).statusCode).toBe(403);
    const { code } = (await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/drones/${drone.id}/pair-code`, headers: s.pilot })).json();
    expect(code).toMatch(/^\d{6}$/);
    const pair = await app.inject({ method: 'POST', url: '/api/v1/drones/pair', payload: { code } });
    expect(pair.statusCode).toBe(200);
    const { mqtt } = pair.json();
    expect(mqtt.username).toBe(drone.id);
    expect((await app.inject({ method: 'POST', url: '/api/v1/drones/pair', payload: { code } })).statusCode).toBe(404);

    // Mauvais mot de passe : refusé.
    await expect(connectAsync(`mqtt://127.0.0.1:${MQTT_PORT}`, { username: drone.id, password: 'faux', reconnectPeriod: 0, connectTimeout: 2000 })).rejects.toThrow();

    const rc = await connectAsync(`mqtt://127.0.0.1:${MQTT_PORT}`, { username: mqtt.username, password: mqtt.password, reconnectPeriod: 0 });
    // La radiocommande annonce ses appareils et reçoit l'accusé.
    const replies: string[] = [];
    await rc.subscribeAsync('sys/product/RC123/status_reply');
    rc.on('message', (topic) => replies.push(topic));
    await rc.publishAsync('sys/product/RC123/status', JSON.stringify({ tid: 't', bid: 'b', method: 'update_topo', data: {} }));
    // Télémétrie de la radiocommande (ignorée) puis de l'aéronef.
    await rc.publishAsync('thing/product/RC123/osd', JSON.stringify({ data: { latitude: 48.85, longitude: 2.35, capacity_percent: 80 } }));
    await rc.publishAsync('thing/product/AC456/osd', JSON.stringify({ data: { latitude: 48.8566, longitude: 2.3522, elevation: 87.5, attitude_head: -90 } }));
    await settle(500);
    expect(replies).toEqual(['sys/product/RC123/status_reply']);
    const seen = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/drones`, headers: s.mate })).json()[0];
    expect(seen.linked).toBe(true);
    expect(seen.position).toMatchObject({ lat: 48.8566, lon: 2.3522, altitude: 87.5, heading: 270 });
    await rc.endAsync();
  });

  it('un autre client MQTT ne peut pas écouter tous les drones', async () => {
    const s = await scenario();
    const drone = (await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/drones`, headers: s.pilot, payload: { name: 'D', brand: 'dji' } })).json();
    const { code } = (await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/drones/${drone.id}/pair-code`, headers: s.pilot })).json();
    const { mqtt } = (await app.inject({ method: 'POST', url: '/api/v1/drones/pair', payload: { code } })).json();
    const spy = await connectAsync(`mqtt://127.0.0.1:${MQTT_PORT}`, { username: mqtt.username, password: mqtt.password, reconnectPeriod: 0 });
    try {
      await expect(spy.subscribeAsync('#')).rejects.toThrow(/Subscribe error/);
      await expect(spy.subscribeAsync('thing/product/+/osd')).rejects.toThrow(/Subscribe error/);
    } finally {
      await spy.endAsync(true);
    }
  });

  it('le pilote retire son drone ; l\'équipier ne le peut pas', async () => {
    const s = await scenario();
    const drone = (await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/drones`, headers: s.pilot, payload: { name: 'X', brand: 'other' } })).json();
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/games/${s.gameId}/drones/${drone.id}`, headers: s.mate })).statusCode).toBe(403);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/games/${s.gameId}/drones/${drone.id}`, headers: s.pilot })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/drones`, headers: s.mate })).json()).toEqual([]);
  });
});

describe('règles pures des drones', () => {
  it('position OSD : aéronef retenu, radiocommande et absence de fix ignorées', () => {
    expect(djiOsdPosition({ data: { latitude: 45, longitude: 3, height: 120, attitude_head: 45 } })).toEqual({ lat: 45, lon: 3, altitude: 120, heading: 45 });
    expect(djiOsdPosition({ data: { latitude: 0, longitude: 0, elevation: 0 } })).toBeNull();
    expect(djiOsdPosition({ data: { latitude: 45, longitude: 3 } })).toBeNull();
    expect(djiOsdPosition('n\'importe quoi')).toBeNull();
  });

  it('adresses internes', () => {
    expect(isPrivateIp('172.18.0.3')).toBe(true);
    expect(isPrivateIp('::ffff:10.0.0.2')).toBe(true);
    expect(isPrivateIp('127.0.0.1')).toBe(true);
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    expect(isPrivateIp('172.32.0.1')).toBe(false);
  });
});
