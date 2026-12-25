import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io as connect, type Socket } from 'socket.io-client';
import { createInvite, type Headers, join, newOrga, openGameWithTeams, runTick, testApp } from './helpers.js';

let app: FastifyInstance;
let base: string;
let orga: Headers;
const sockets: Socket[] = [];

beforeAll(async () => {
  app = await testApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('adresse inattendue');
  base = `http://127.0.0.1:${addr.port}`;
  orga = await newOrga(app);
});
afterAll(async () => {
  sockets.forEach((s) => s.close());
  await app.close();
});

const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));

async function client(headers: Headers) {
  const received: Array<{ event: string; data: any }> = [];
  const socket = connect(base, { path: '/realtime', auth: { token: headers.authorization.slice(7) }, transports: ['websocket'] });
  sockets.push(socket);
  socket.onAny((event, data) => received.push({ event, data }));
  await new Promise<void>((resolve, reject) => {
    socket.on('hello', () => resolve());
    socket.on('connect_error', reject);
  });
  await settle(200);
  return { socket, received, of: (event: string) => received.filter((r) => r.event === event).map((r) => r.data) };
}

async function scenario() {
  const ids = await openGameWithTeams(app, orga);
  const unit = async (name: string, parentId: string | null) =>
    (await app.inject({ method: 'POST', url: `/api/v1/games/${ids.gameId}/units`, headers: orga, payload: { teamId: ids.blueId, name, parentId, kind: 'squad' } })).json().id as string;
  const G1 = await unit('Alpha', null);
  const member = async (teamId: string, level: number, unitId: string | null, nickname: string) => {
    const token = (await createInvite(app, orga, ids.gameId, { teamId, level, unitId })).json().token;
    const headers = (await join(app, token, nickname)).headers!;
    const me = (await app.inject({ method: 'GET', url: '/api/v1/me', headers })).json();
    return { headers, id: me.membershipId as string };
  };
  const a1 = await member(ids.blueId, 5, G1, 'Alpha1');
  const b1 = await member(ids.blueId, 5, null, 'Bleu2');
  const r1 = await member(ids.redId, 5, null, 'Rouge');
  return { ...ids, G1, a1, b1, r1 };
}

const url = (s: { gameId: string }, rest = '') => `/api/v1/games/${s.gameId}/missions${rest}`;

describe('missions (D94)', () => {
  it('cachée jusqu\'à l\'attribution, puis aux seuls destinataires ; accusé ; jugée avec des points', async () => {
    const s = await scenario();
    const ca = await client(s.a1.headers);
    const cb = await client(s.b1.headers);
    const cr = await client(s.r1.headers);
    const created = await app.inject({
      method: 'POST',
      url: url(s),
      headers: orga,
      payload: { title: 'Sabotage', description: 'Détruire le relais', objectives: ['Atteindre le relais', 'Poser la charge'], position: [2.35, 48.85] },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    await settle();
    // Brouillon : personne ne le voit, même dans les trames.
    expect(ca.of('mission:upserted')).toEqual([]);
    expect((await app.inject({ method: 'GET', url: url(s), headers: s.a1.headers })).json()).toEqual([]);
    // Un joueur ne crée pas de mission.
    expect((await app.inject({ method: 'POST', url: url(s), headers: s.a1.headers, payload: { title: 'x' } })).statusCode).toBe(404);

    const assigned = await app.inject({ method: 'POST', url: url(s, `/${id}/assign`), headers: orga, payload: { target: 'unit', teamId: s.blueId, unitId: s.G1 } });
    expect(assigned.json()).toMatchObject({ status: 'assigned', targetName: 'Alpha', recipients: [expect.objectContaining({ membershipId: s.a1.id, ackAt: null })] });
    await settle();
    expect(ca.of('mission:upserted')).toEqual([expect.objectContaining({ id, title: 'Sabotage' })]);
    expect(cb.of('mission:upserted')).toEqual([]);
    expect(cr.of('mission:upserted')).toEqual([]);

    const ack = await app.inject({ method: 'POST', url: url(s, `/${id}/ack`), headers: s.a1.headers });
    expect(ack.json().recipients[0].ackAt).not.toBeNull();
    expect((await app.inject({ method: 'POST', url: url(s, `/${id}/ack`), headers: s.b1.headers })).statusCode).toBe(404);

    const resolved = await app.inject({ method: 'POST', url: url(s, `/${id}/resolve`), headers: orga, payload: { result: 'success', scoreDelta: 50 } });
    expect(resolved.json()).toMatchObject({ status: 'success', scoreDelta: 50 });
    const journal = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/journal`, headers: orga })).json();
    expect(journal.map((e: { type: string }) => e.type)).toEqual(expect.arrayContaining(['mission_assigned', 'mission_resolved', 'score_adjusted']));
    // Une mission jugée ne se réattribue pas.
    expect((await app.inject({ method: 'POST', url: url(s, `/${id}/assign`), headers: orga, payload: { target: 'team', teamId: s.blueId } })).statusCode).toBe(409);
  });

  it('réattribuer retire la mission aux anciens destinataires', async () => {
    const s = await scenario();
    const ca = await client(s.a1.headers);
    const id = (await app.inject({ method: 'POST', url: url(s), headers: orga, payload: { title: 'Reco' } })).json().id;
    await app.inject({ method: 'POST', url: url(s, `/${id}/assign`), headers: orga, payload: { target: 'member', teamId: s.blueId, membershipId: s.a1.id } });
    await app.inject({ method: 'POST', url: url(s, `/${id}/assign`), headers: orga, payload: { target: 'member', teamId: s.blueId, membershipId: s.b1.id } });
    await settle();
    expect(ca.of('mission:removed')).toEqual([{ id }]);
    expect((await app.inject({ method: 'GET', url: url(s), headers: s.a1.headers })).json()).toEqual([]);
    expect((await app.inject({ method: 'GET', url: url(s), headers: s.b1.headers })).json()).toHaveLength(1);
    // Un joueur d'une autre équipe ne peut pas être visé avec l'équipe bleue.
    const wrong = await app.inject({ method: 'POST', url: url(s, `/${id}/assign`), headers: orga, payload: { target: 'member', teamId: s.blueId, membershipId: s.r1.id } });
    expect(wrong.statusCode).toBe(404);
  });

  const post = (s: { gameId: string }, rest: string, headers: Headers, payload?: object) => app.inject({ method: 'POST', url: url(s, rest), headers, payload });
  const phase = (n: number, extra = {}) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, text: `Phase ${n}`, ...extra });
  const icon = { id: '00000000-0000-4000-8000-0000000000aa', iconKey: 'task-seize', position: [2.35, 48.85] };
  const photo = '00000000-0000-4000-8000-0000000000bb';
  const setStatus = async (s: { gameId: string }, status: string) => expect((await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/status`, headers: orga, payload: { status } })).statusCode).toBe(200);

  it('phases une par une : la suite (texte, photos, icônes) n\'arrive qu\'après, même dans les trames ; seul le chef valide', async () => {
    const s = await scenario();
    const chief = await (async () => {
      const token = (await createInvite(app, orga, s.gameId, { teamId: s.blueId, level: 4, unitId: s.G1 })).json().token;
      const headers = (await join(app, token, 'Chef')).headers!;
      return { headers };
    })();
    const ca = await client(s.a1.headers);
    const body = { title: 'Raid', phases: [phase(1), phase(2, { photoIds: [photo], icons: [icon] }), phase(3)], progressive: true };
    const id = (await post(s, '', orga, body)).json().id as string;
    await post(s, `/${id}/assign`, orga, { target: 'unit', teamId: s.blueId, unitId: s.G1 });
    const ack = await post(s, `/${id}/ack`, s.a1.headers);
    await settle();
    for (const text of [ack.body, JSON.stringify(ca.received)]) {
      expect(text).toContain('Phase 1');
      expect(text).not.toContain('Phase 2');
      expect(text).not.toContain('task-seize');
      expect(text).not.toContain(photo);
    }
    expect((await post(s, `/${id}/phases/${phase(1).id}`, s.a1.headers, { done: true })).statusCode).toBe(403);
    // Une phase pas encore dévoilée est introuvable pour le chef.
    expect((await post(s, `/${id}/phases/${phase(2).id}`, chief.headers, { done: true })).statusCode).toBe(404);
    const next = await post(s, `/${id}/phases/${phase(1).id}`, chief.headers, { done: true });
    expect(next.json().phases.map((p: { text: string }) => p.text)).toEqual(['Phase 1', 'Phase 2']);
    expect(next.json().phases[1]).toMatchObject({ photoIds: [photo], icons: [{ iconKey: 'task-seize', color: '#FFD24D' }] });
    await settle();
    expect(ca.of('mission:alert').map((a) => a.kind)).toEqual(['new', 'phase']);
    // L'orga enregistre la mission : la phase faite le reste, même par la forme simple d'un ancien client.
    const put = await app.inject({ method: 'PUT', url: url(s, `/${id}`), headers: orga, payload: { title: 'Raid', objectives: ['Phase 1', 'Phase 2', 'Phase 3'] } });
    expect(put.json().phases[0].doneAt).not.toBeNull();
    expect(put.json().phases[1].icons).toHaveLength(1);
    expect(put.json().progressive).toBe(true);
  });

  it('phases toutes visibles dès le départ, si l\'orga le choisit', async () => {
    const s = await scenario();
    const id = (await post(s, '', orga, { title: 'Raid', phases: [phase(1), phase(2)], progressive: false })).json().id as string;
    await post(s, `/${id}/assign`, orga, { target: 'member', teamId: s.blueId, membershipId: s.a1.id });
    const list = (await app.inject({ method: 'GET', url: url(s), headers: s.a1.headers })).json();
    expect(list[0].phases).toHaveLength(2);
    expect((await post(s, `/${id}/phases/${phase(2).id}`, s.a1.headers, { done: true })).statusCode).toBe(200);
  });

  it('compte rendu : texte filtré pour l\'orga, caché aux joueurs ; relance aux seuls retardataires', async () => {
    const s = await scenario();
    const id = (await post(s, '', orga, { title: 'Reco' })).json().id as string;
    await post(s, `/${id}/assign`, orga, { target: 'team', teamId: s.blueId });
    const [ca, cb] = [await client(s.a1.headers), await client(s.b1.headers)];
    await post(s, `/${id}/ack`, s.a1.headers);
    expect((await post(s, `/${id}/remind`, orga)).statusCode).toBe(204);
    expect((await post(s, `/${id}/report`, s.a1.headers, { text: 'Pont tenu', position: [2.35, 48.85] })).json().report).toMatchObject({ name: 'Alpha1', text: '', position: null });
    await settle();
    expect(ca.of('mission:alert')).toEqual([]);
    expect(cb.of('mission:alert')).toEqual([{ id, title: 'Reco', kind: 'remind' }]);
    expect(JSON.stringify(cb.received)).not.toContain('Pont tenu');
    const seen = (await app.inject({ method: 'GET', url: url(s), headers: orga })).json();
    expect(seen[0].report).toMatchObject({ text: 'Pont tenu', name: 'Alpha1' });
    // L'adversaire ne trouve rien.
    expect((await post(s, `/${id}/report`, s.r1.headers, { text: 'x' })).statusCode).toBe(404);
  });

  it('durée limitée : décompte seulement partie en cours, puis échec ou à juger ; départ après une autre mission', async () => {
    const s = await scenario();
    const first = (await post(s, '', orga, { title: 'Une', durationMin: 10 })).json().id as string;
    const to = { target: 'team', teamId: s.blueId };
    const second = (await post(s, '', orga, { title: 'Deux', durationMin: 5, failOnTimeout: false, launch: { to, when: { kind: 'mission', missionId: first, result: 'failure' } } })).json().id as string;
    expect((await app.inject({ method: 'GET', url: url(s), headers: s.a1.headers })).json()).toEqual([]);
    const waiting = (await post(s, `/${first}/assign`, orga, to)).json();
    expect(waiting).toMatchObject({ dueAt: null, remainingMs: 600_000 });
    await setStatus(s, 'running');
    const get = async (id: string) => (await app.inject({ method: 'GET', url: url(s), headers: orga })).json().find((m: { id: string }) => m.id === id);
    expect((await get(first)).dueAt).not.toBeNull();
    await setStatus(s, 'paused');
    expect((await get(first)).remainingMs).toBeGreaterThan(590_000);
    await setStatus(s, 'running');
    // La boucle du serveur tourne aussi : on attend le résultat plutôt que de compter les tours.
    await runTick(app.missions, Date.now() + 11 * 60_000);
    await vi.waitFor(async () => expect((await get(first)).status).toBe('failure'), 5_000);
    await vi.waitFor(async () => expect((await get(second)).status).toBe('assigned'), 5_000);
    await runTick(app.missions, Date.now() + 6 * 60_000);
    await vi.waitFor(async () => expect(await get(second)).toMatchObject({ status: 'assigned', dueAt: null, remainingMs: 0 }), 5_000);
  });

  it('départ quand une équipe entre dans une zone ; la zone cachée est montrée aux seuls destinataires', async () => {
    const s = await scenario();
    const zone = (
      await app.inject({
        method: 'POST',
        url: `/api/v1/games/${s.gameId}/zones`,
        headers: orga,
        payload: { name: 'Secret', shape: 'circle', geometry: { type: 'Point', coordinates: [2.35, 48.85] }, style: { radius: 50, hideName: true }, visibility: { mode: 'orga', teamIds: [] } },
      })
    ).json().id as string;
    const launch = { to: { target: 'member', teamId: s.blueId, membershipId: s.a1.id }, when: { kind: 'zone', zoneId: zone, teamId: s.blueId } };
    const id = (await post(s, '', orga, { title: 'Embuscade', zoneId: zone, launch })).json().id as string;
    await setStatus(s, 'running');
    const ca = await client(s.a1.headers);
    await runTick(app.missions);
    expect(ca.of('mission:upserted')).toEqual([]);
    await ca.socket.emitWithAck('position', { lon: 2.35, lat: 48.85, accuracy: 5, recordedAt: new Date().toISOString() });
    await vi.waitFor(() => expect(ca.of('mission:upserted')).toHaveLength(1), 8_000);
    expect(ca.of('mission:upserted')[0]).toMatchObject({ id, launch: null, area: { id: zone, name: '', triggers: [] } });
    expect((await app.inject({ method: 'GET', url: url(s), headers: s.b1.headers })).json()).toEqual([]);
    // Références d'une autre partie : refusées.
    const other = await scenario();
    expect((await post(other, '', orga, { title: 'x', zoneId: zone })).statusCode).toBe(404);
  });
});
