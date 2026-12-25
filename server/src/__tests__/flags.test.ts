import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io as connect, type Socket } from 'socket.io-client';
import { createInvite, type Headers, join, newOrga, openGameWithTeams, runTick, testApp } from './helpers.js';

let app: FastifyInstance;
let base: string;
let orga: Headers;
let orga2: Headers;
const sockets: Socket[] = [];

beforeAll(async () => {
  app = await testApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('adresse inattendue');
  base = `http://127.0.0.1:${addr.port}`;
  orga = await newOrga(app);
  orga2 = await newOrga(app);
});
afterAll(async () => {
  sockets.forEach((s) => s.close());
  await app.close();
});

async function client(headers: Headers) {
  const received: Array<{ event: string; data: any }> = [];
  const socket = connect(base, { path: '/realtime', auth: { token: headers.authorization.slice(7) }, transports: ['websocket'] });
  sockets.push(socket);
  socket.onAny((event, data) => received.push({ event, data }));
  await new Promise<void>((resolve, reject) => {
    socket.on('hello', () => resolve());
    socket.on('connect_error', reject);
  });
  return { socket, received, of: (event: string) => received.filter((r) => r.event === event).map((r) => r.data) };
}
const emit = (socket: Socket, event: string, data: object) => new Promise<{ ok: boolean }>((resolve) => socket.emit(event, data, resolve));
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));

const G = (s: { gameId: string }) => `/api/v1/games/${s.gameId}`;

async function scenario() {
  const ids = await openGameWithTeams(app, orga);
  const invite = async (teamId: string) => (await createInvite(app, orga, ids.gameId, { teamId, level: 5 })).json().token as string;
  const a = (await join(app, await invite(ids.blueId), 'Bleu-A')).headers!;
  const r = (await join(app, await invite(ids.redId), 'Rouge-R')).headers!;
  const tag = async (name: string) => (await app.inject({ method: 'POST', url: `${G(ids)}/flag-tags`, headers: orga, payload: { name } })).json() as { id: string; code: string };
  const flag = async (body: object) => app.inject({ method: 'POST', url: `${G(ids)}/flags`, headers: orga, payload: { position: [2.35, 48.85], ...body } });
  const capture = (h: Headers, flagId: string, code: string) => app.inject({ method: 'POST', url: `${G(ids)}/flags/${flagId}/capture`, headers: h, payload: { code } });
  const patch = (flagId: string, body: object) => app.inject({ method: 'PATCH', url: `${G(ids)}/flags/${flagId}`, headers: orga, payload: body });
  const setStatus = (status: string) => app.inject({ method: 'POST', url: `${G(ids)}/status`, headers: orga, payload: { status } });
  const enable = () => app.inject({ method: 'PATCH', url: G(ids), headers: orga, payload: { modes: ['flags'] } });
  return { ...ids, a, r, tag, flag, capture, patch, setStatus, enable };
}

describe('capture de drapeaux (D71)', () => {
  it("l'orga pose des drapeaux dès le brouillon ; les joueurs ne les voient qu'une fois le mode activé, sans le QR", async () => {
    const s = await scenario();
    const t = await s.tag('Alpha');
    const f = (await s.flag({ name: 'Alpha', tagId: t.id, ownerTeamId: s.blueId })).json();
    expect(f).toMatchObject({ name: 'Alpha', ownerTeamId: s.blueId, tagId: t.id, hasQr: true });
    expect((await app.inject({ method: 'GET', url: `${G(s)}/flags`, headers: s.a })).json()).toEqual([]);
    expect((await s.enable()).json().modes).toEqual(['flags']);
    const seen = (await app.inject({ method: 'GET', url: `${G(s)}/flags`, headers: s.r })).json();
    expect(seen).toEqual([expect.objectContaining({ id: f.id, ownerTeamId: s.blueId, tagId: null, hasQr: true })]);
    // Un joueur ne pose ni ne modifie rien.
    expect((await app.inject({ method: 'POST', url: `${G(s)}/flags`, headers: s.a, payload: { name: 'X', position: [2, 47] } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'PATCH', url: `${G(s)}/flags/${f.id}`, headers: s.a, payload: { ownerTeamId: null } })).statusCode).toBe(404);
  });

  it('capture par le bon QR, en partie en cours seulement ; diffusée à tous et notée au journal', async () => {
    const s = await scenario();
    await s.enable();
    const t = await s.tag('Bravo');
    const other = await s.tag('Charlie');
    const f = (await s.flag({ name: 'Bravo', tagId: t.id })).json();
    expect((await s.capture(s.a, f.id, t.code)).json().error.code).toBe('GAME_NOT_RUNNING');
    await s.setStatus('running');
    const cr = await client(s.r);
    expect((await s.capture(s.a, f.id, other.code)).json().error.code).toBe('FLAG_CODE');
    const ok = await s.capture(s.a, f.id, `https://exemple.fr/f/${t.code.toLowerCase()}`);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ flag: { ownerTeamId: s.blueId }, capture: null });
    expect(ok.json().flag.capturedAt).not.toBeNull();
    expect((await s.capture(s.a, f.id, t.code)).json().error.code).toBe('FLAG_OWN');
    // L'adversaire le reprend.
    expect((await s.capture(s.r, f.id, t.code)).json().flag.ownerTeamId).toBe(s.redId);
    await settle();
    expect(cr.of('flag:upserted').map((x: { ownerTeamId: string }) => x.ownerTeamId)).toEqual([s.blueId, s.redId]);
    expect(JSON.stringify(cr.received)).not.toContain(t.code);
    const journal = (await app.inject({ method: 'GET', url: `${G(s)}/journal`, headers: orga })).json();
    expect(journal.filter((e: { type: string }) => e.type === 'flag_captured')).toHaveLength(2);
    // Replay : chaque version y est.
    const meta = (await app.inject({ method: 'GET', url: `${G(s)}/replay`, headers: orga })).json();
    expect(meta.flags.map((v: { flag: { ownerTeamId: string | null } }) => v.flag.ownerTeamId)).toEqual([null, s.blueId, s.redId]);
  });

  it("conditions : il faut tenir le drapeau précédent ; pas de boucle ; verrou de l'orga", async () => {
    const s = await scenario();
    await s.enable();
    const t1 = await s.tag('Un');
    const t2 = await s.tag('Deux');
    const f1 = (await s.flag({ name: 'Un', tagId: t1.id })).json();
    const f2 = (await s.flag({ name: 'Deux', tagId: t2.id, prerequisites: { flagIds: [f1.id] } })).json();
    expect((await s.patch(f1.id, { prerequisites: { flagIds: [f2.id], mode: 'all' } })).statusCode).toBe(400);
    await s.setStatus('running');
    expect((await s.capture(s.a, f2.id, t2.code)).json().error.code).toBe('FLAG_PREREQUISITES');
    await s.capture(s.a, f1.id, t1.code);
    expect((await s.capture(s.a, f2.id, t2.code)).statusCode).toBe(200);
    // L'orga change le camp et bloque la capture à tout moment.
    expect((await s.patch(f2.id, { ownerTeamId: s.redId, orgaLocked: true })).json()).toMatchObject({ ownerTeamId: s.redId, orgaLocked: true });
    expect((await s.capture(s.a, f2.id, t2.code)).json().error.code).toBe('FLAG_LOCKED');
    // Un QR ne sert qu'à un drapeau par partie.
    expect((await s.patch(f2.id, { tagId: t1.id })).statusCode).toBe(409);
  });

  it("conditions propres à chaque équipe : Bleu par 1 et 2, Rouge par 4 et 5 (D75)", async () => {
    const s = await scenario();
    await s.enable();
    const names = ['Un', 'Deux', 'Trois', 'Quatre', 'Cinq'];
    const tags: Array<{ id: string; code: string }> = [];
    const made: Array<{ id: string }> = [];
    for (const name of names) {
      const tg = await s.tag(name);
      tags.push(tg);
      made.push((await s.flag({ name, tagId: tg.id })).json());
    }
    const [u, d, mid, q, c] = made as [{ id: string }, { id: string }, { id: string }, { id: string }, { id: string }];
    const res = await s.patch(mid.id, {
      prerequisites: { flagIds: [], mode: 'all', byTeam: { [s.blueId]: { flagIds: [u.id, d.id], mode: 'all' }, [s.redId]: { flagIds: [q.id, c.id], mode: 'all' } } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().prerequisites.byTeam[s.redId]).toEqual({ flagIds: [q.id, c.id], mode: 'all' });
    // Pas de boucle pour Rouge : le drapeau 4 ne peut pas demander le milieu si le milieu demande 4.
    expect((await s.patch(q.id, { prerequisites: { flagIds: [], mode: 'all', byTeam: { [s.redId]: { flagIds: [mid.id], mode: 'all' } } } })).statusCode).toBe(400);
    // Mais pour Bleu, rien ne tourne en rond : accepté, puis retiré.
    expect((await s.patch(q.id, { prerequisites: { flagIds: [], mode: 'all', byTeam: { [s.blueId]: { flagIds: [mid.id], mode: 'all' } } } })).statusCode).toBe(200);
    await s.patch(q.id, { prerequisites: { flagIds: [], mode: 'all', byTeam: {} } });
    await s.setStatus('running');
    const code = (i: number) => tags[i]!.code;
    // Bleu tient 1 et 2 : le milieu s'ouvre pour lui ; Rouge, sans 4 et 5, attend.
    await s.capture(s.a, u.id, code(0));
    await s.capture(s.a, d.id, code(1));
    expect((await s.capture(s.r, mid.id, code(2))).json().error.code).toBe('FLAG_PREREQUISITES');
    expect((await s.capture(s.a, mid.id, code(2))).statusCode).toBe(200);
    // Rouge prend 4 et 5 : il peut reprendre le milieu, même sans 1 ni 2.
    await s.capture(s.r, q.id, code(3));
    await s.capture(s.r, c.id, code(4));
    expect((await s.capture(s.r, mid.id, code(2))).json().flag.ownerTeamId).toBe(s.redId);
    // Supprimer un drapeau le retire aussi des conditions d'équipe.
    await app.inject({ method: 'DELETE', url: `${G(s)}/flags/${c.id}`, headers: orga });
    const after = (await app.inject({ method: 'GET', url: `${G(s)}/flags`, headers: s.a })).json().find((f: { id: string }) => f.id === mid.id);
    expect(after.prerequisites.byTeam[s.redId].flagIds).toEqual([q.id]);
  });

  it("score (D76) : points de tenue hors pauses, valeur des drapeaux, bonus, correction, victoire au score", async () => {
    app.scores.stop(); // la boucle est menée à la main, horloge comprise
    const s = await scenario();
    await s.enable();
    const rules = (scoring: object) => app.inject({ method: 'PATCH', url: G(s), headers: orga, payload: { flagRules: { scoring: { enabled: true, ...scoring } } } });
    expect((await rules({ holdPointsPerMin: 10, captureBonus: 5, useFlagValues: true, target: 100, onVictory: 'end' })).statusCode).toBe(200);
    const t1 = await s.tag('Haut');
    const t2 = await s.tag('Bas');
    const f1 = (await s.flag({ name: 'Haut', tagId: t1.id, value: 2 })).json();
    const f2 = (await s.flag({ name: 'Bas', tagId: t2.id, ownerTeamId: s.redId })).json();
    expect(f1.value).toBe(2);
    await s.setStatus('running');
    const cr = await client(s.r);
    // Bleu prend « Haut » (valeur 2) : bonus 5 × 2.
    await s.capture(s.a, f1.id, t1.code);
    const board = async () => (await app.inject({ method: 'GET', url: `${G(s)}/flag-state`, headers: s.r })).json().score;
    const pts = async (team: string) => (await board()).scores.find((x: { teamId: string }) => x.teamId === team).points;
    expect(await pts(s.blueId)).toBe(10);
    // Une minute de jeu, par pas de 5 s : Bleu 10 × 2 / min, Rouge 10 × 1 / min.
    const t0 = Date.now();
    await runTick(app.scores, t0);
    for (let i = 1; i <= 12; i++) await runTick(app.scores, t0 + i * 5000);
    expect(await pts(s.blueId)).toBeCloseTo(30);
    expect(await pts(s.redId)).toBeCloseTo(10);
    expect((await board()).playedMs).toBe(60_000);
    // En pause, rien ne s'ajoute, même longtemps après.
    await s.setStatus('paused');
    await runTick(app.scores, t0 + 600_000);
    await s.setStatus('running');
    await runTick(app.scores, t0 + 601_000);
    await runTick(app.scores, t0 + 602_000);
    expect(await pts(s.blueId)).toBeCloseTo(30 + 20 / 60);
    // Pénalité de l'orga, notée au journal et visible des joueurs ; un joueur ne peut pas corriger.
    const adj = (h: Record<string, string>, body: object) => app.inject({ method: 'POST', url: `${G(s)}/flag-score/adjust`, headers: h, payload: body });
    expect((await adj(s.a, { teamId: s.blueId, delta: 50, reason: 'Triche' })).statusCode).not.toBe(200);
    expect((await adj(orga, { teamId: s.redId, delta: -5, reason: 'Hors zone' })).json().scores.find((x: { teamId: string }) => x.teamId === s.redId).points).toBeCloseTo(5 + 10 / 60);
    await settle();
    expect(cr.of('score:update').length).toBeGreaterThan(0);
    // Bonus de mission : Bleu dépasse 100, gagne, et la partie se termine (choix « terminer »).
    const won = (await adj(orga, { teamId: s.blueId, delta: 80, reason: 'Mission radio' })).json();
    expect(won.victory).toMatchObject({ teamId: s.blueId, reason: 'target' });
    expect((await app.inject({ method: 'GET', url: G(s), headers: orga })).json().status).toBe('ended');
    const journal = (await app.inject({ method: 'GET', url: `${G(s)}/journal`, headers: orga })).json();
    expect(journal.map((e: { type: string }) => e.type)).toEqual(expect.arrayContaining(['score_adjusted', 'flag_victory']));
    void f2;
    cr.socket.close();
  });

  it("score (D76) : tous les drapeaux tenus, ou l'équipe en tête quand l'orga termine", async () => {
    app.scores.stop();
    const s = await scenario();
    await s.enable();
    await app.inject({ method: 'PATCH', url: G(s), headers: orga, payload: { flagRules: { scoring: { enabled: true, allFlagsWin: true } } } });
    const t1 = await s.tag('A');
    const t2 = await s.tag('B');
    const f1 = (await s.flag({ name: 'A', tagId: t1.id })).json();
    const f2 = (await s.flag({ name: 'B', tagId: t2.id, ownerTeamId: s.redId })).json();
    await s.setStatus('running');
    await s.capture(s.a, f1.id, t1.code);
    const state = async (gs: { gameId: string }) => (await app.inject({ method: 'GET', url: `${G(gs)}/flag-state`, headers: orga })).json().score;
    expect((await state(s)).victory).toBeNull();
    await s.capture(s.a, f2.id, t2.code);
    // Prévenir seulement (par défaut) : la partie continue.
    expect((await state(s)).victory).toMatchObject({ teamId: s.blueId, reason: 'allFlags' });
    expect((await app.inject({ method: 'GET', url: G(s), headers: orga })).json().status).toBe('running');

    // Autre partie : pas de seuil ; l'orga termine, l'équipe en tête gagne.
    const o = await scenario();
    await o.enable();
    await app.inject({ method: 'PATCH', url: G(o), headers: orga, payload: { flagRules: { scoring: { enabled: true } } } });
    await o.setStatus('running');
    await app.inject({ method: 'POST', url: `${G(o)}/flag-score/adjust`, headers: orga, payload: { teamId: o.redId, delta: 3, reason: 'Bonus' } });
    await o.setStatus('ended');
    expect((await state(o)).victory).toMatchObject({ teamId: o.redId, reason: 'ended' });
    // Remise à zéro.
    expect((await app.inject({ method: 'POST', url: `${G(s)}/flag-score/reset`, headers: orga })).json()).toMatchObject({ victory: null, playedMs: 0 });
  });

  it("les QR appartiennent au compte : ils resservent dans une autre partie, pas chez un autre orga", async () => {
    const s1 = await scenario();
    const t = await s1.tag('Réutilisable');
    const s2 = await scenario();
    const tags = (await app.inject({ method: 'GET', url: `${G(s2)}/flag-tags`, headers: orga })).json();
    expect(tags.map((x: { id: string }) => x.id)).toContain(t.id);
    expect((await s2.flag({ name: 'Encore', tagId: t.id })).statusCode).toBe(201);
    // Un autre orga ne voit pas ces QR et ne peut pas s'en servir.
    const other = await openGameWithTeams(app, orga2);
    expect((await app.inject({ method: 'GET', url: `${G(other)}/flag-tags`, headers: orga2 })).json()).toEqual([]);
    const res = await app.inject({ method: 'POST', url: `${G(other)}/flags`, headers: orga2, payload: { name: 'Vol', position: [2, 47], tagId: t.id } });
    expect(res.statusCode).toBe(400);
  });

  it("perk verrou : l'adversaire ne prend plus le drapeau, sauf si un brouilleur le neutralise", async () => {
    const s = await scenario();
    await s.enable();
    const t = await s.tag('Delta');
    const f = (await s.flag({ name: 'Delta', tagId: t.id, ownerTeamId: s.blueId, position: [2.35, 48.85] })).json();
    const other = (await s.flag({ name: 'Echo', ownerTeamId: s.redId, position: [2.4, 48.9] })).json();
    await s.setStatus('running');
    const grant = (teamId: string, perkId: string, params: object = {}) =>
      app.inject({ method: 'PUT', url: `${G(s)}/teams/${teamId}/perks/${perkId}`, headers: orga, payload: { allowedLevels: [5], cooldownSec: 0, uses: null, params } });
    await grant(s.blueId, 'flagLock', { durationSec: 120 });
    await grant(s.redId, 'jammer', { radius: 100 });
    const launch = (h: Headers, perkId: string, body: object) => app.inject({ method: 'POST', url: `${G(s)}/perks/${perkId}/activate`, headers: h, payload: { center: [0, 0], ...body } });
    expect((await launch(s.a, 'flagLock', { flagId: other.id })).json().error.code).toBe('FLAG_NOT_OWNED');
    const lock = await launch(s.a, 'flagLock', { flagId: f.id });
    expect(lock.statusCode).toBe(201);
    expect(lock.json()).toMatchObject({ flagId: f.id, center: [2.35, 48.85] });
    // Le verrou se voit de l'adversaire.
    const seen = (await app.inject({ method: 'GET', url: `${G(s)}/perks`, headers: s.r })).json();
    expect(seen.activations.map((x: { id: string }) => x.id)).toContain(lock.json().id);
    expect((await s.capture(s.r, f.id, t.code)).json().error.code).toBe('FLAG_LOCKED');
    expect((await launch(s.r, 'jammer', { center: [2.3505, 48.85] })).statusCode).toBe(201);
    await settle(1600);
    expect((await s.capture(s.r, f.id, t.code)).json().flag.ownerTeamId).toBe(s.redId);
  }, 15_000);

  it("perk alarme : l'équipe est prévenue à l'entrée d'un ennemi, une seule fois ; l'ennemi n'en sait rien", async () => {
    const s = await scenario();
    await s.enable();
    const f = (await s.flag({ name: 'Foxtrot', ownerTeamId: s.blueId, position: [2.35, 48.85] })).json();
    await s.setStatus('running');
    await app.inject({ method: 'PUT', url: `${G(s)}/teams/${s.blueId}/perks/flagAlarm`, headers: orga, payload: { allowedLevels: [5], cooldownSec: 0, params: { radius: 60 } } });
    const ca = await client(s.a);
    const cr = await client(s.r);
    const alarm = await app.inject({ method: 'POST', url: `${G(s)}/perks/flagAlarm/activate`, headers: s.a, payload: { center: [0, 0], flagId: f.id } });
    expect(alarm.statusCode).toBe(201);
    await emit(cr.socket, 'position', { lon: 2.3512, lat: 48.85, accuracy: 5 });
    await settle(1300);
    expect(ca.of('flag:alarm')).toEqual([]);
    await emit(cr.socket, 'position', { lon: 2.3502, lat: 48.8501, accuracy: 5 });
    await settle(2300);
    expect(ca.of('flag:alarm')).toEqual([expect.objectContaining({ flagId: f.id, flagName: 'Foxtrot', count: 1 })]);
    expect(cr.of('flag:alarm')).toEqual([]);
    expect(JSON.stringify(cr.received)).not.toContain(alarm.json().id);
  }, 15_000);

  it("délai de capture : rester dans la zone ; un ennemi suspend, sortir annule ; grades autorisés", async () => {
    const s = await scenario();
    app.flags.stop(); // la boucle est menée à la main, horloge comprise
    await app.inject({
      method: 'PATCH',
      url: G(s),
      headers: orga,
      payload: { modes: ['flags'], flagRules: { captureLevels: [5], contestLevels: [5], captureDelay: { enabled: true, durationSec: 5, diameter: 40 } } },
    });
    const t = await s.tag('Golf');
    const f = (await s.flag({ name: 'Golf', tagId: t.id, ownerTeamId: s.redId, position: [2.35, 48.85] })).json();
    await s.setStatus('running');
    const ca = await client(s.a);
    const cr = await client(s.r);
    // Grade non autorisé : un chef de groupe (niveau 4).
    const chief = (await join(app, (await createInvite(app, orga, s.gameId, { teamId: s.blueId, level: 4 })).json().token, 'Chef')).headers!;
    expect((await s.capture(chief, f.id, t.code)).json().error.code).toBe('FLAG_LEVEL');
    // Hors de la zone au scan : refusé.
    const far = (await join(app, (await createInvite(app, orga, s.gameId, { teamId: s.blueId, level: 5 })).json().token, 'Loin')).headers!;
    const cf = await client(far);
    await emit(cf.socket, 'position', { lon: 2.352, lat: 48.85, accuracy: 5 });
    await settle();
    expect((await s.capture(far, f.id, t.code)).json().error.code).toBe('FLAG_TOO_FAR');

    await emit(ca.socket, 'position', { lon: 2.35, lat: 48.85, accuracy: 5 });
    await settle();
    const started = await s.capture(s.a, f.id, t.code);
    expect(started.statusCode).toBe(200);
    expect(started.json()).toMatchObject({ flag: { ownerTeamId: s.redId }, capture: { teamId: s.blueId, by: 'Bleu-A', paused: null, progressMs: 0 } });
    await settle();
    // L'adversaire voit le drapeau « charger », sans savoir qui le prend.
    expect(cr.of('flag:capture')).toEqual([expect.objectContaining({ flagId: f.id, teamId: s.blueId, by: null, membershipId: null })]);
    expect((await s.capture(s.r, f.id, t.code)).json().error.code).toBe('FLAG_OWN');
    const state = (await app.inject({ method: 'GET', url: `${G(s)}/flag-state`, headers: s.r })).json();
    expect(state.rules.captureDelay).toEqual({ enabled: true, durationSec: 5, diameter: 40 });
    expect(state.captures).toEqual([expect.objectContaining({ flagId: f.id, by: null })]);
    const t0 = Date.now();
    await runTick(app.flags, t0 + 2000);
    // Un ennemi entre : la capture s'arrête.
    await emit(cr.socket, 'position', { lon: 2.3501, lat: 48.85, accuracy: 5 });
    await settle();
    await runTick(app.flags, t0 + 3000);
    const [paused] = app.flags.currentCaptures(s.gameId, { kind: 'orga' });
    expect(paused).toMatchObject({ paused: 'contested' });
    await runTick(app.flags, t0 + 30_000);
    expect(app.flags.currentCaptures(s.gameId, { kind: 'orga' })[0]!.progressMs).toBe(paused!.progressMs);
    // Il est touché : on est de nouveau seul, la capture reprend puis aboutit.
    await emit(cr.socket, 'status', { status: 'out' });
    await settle();
    await runTick(app.flags, t0 + 31_000);
    expect(app.flags.currentCaptures(s.gameId, { kind: 'orga' })[0]!.paused).toBeNull();
    await runTick(app.flags, t0 + 35_000);
    expect(app.flags.currentCaptures(s.gameId, { kind: 'orga' })).toEqual([]);
    const after = (await app.inject({ method: 'GET', url: `${G(s)}/flags`, headers: s.r })).json();
    expect(after[0].ownerTeamId).toBe(s.blueId);
    await settle();
    expect(ca.of('flag:captureEnded')).toEqual([expect.objectContaining({ flagId: f.id, result: 'captured' })]);

    // Reprise par les rouges ; un verrou posé pendant la capture la suspend, puis le joueur sort : annulée.
    await emit(cr.socket, 'status', { status: 'alive' });
    const lock = await app.inject({ method: 'PUT', url: `${G(s)}/teams/${s.blueId}/perks/flagLock`, headers: orga, payload: { allowedLevels: [5], cooldownSec: 0, params: { durationSec: 600 } } });
    expect(lock.statusCode).toBeLessThan(300);
    expect((await s.capture(s.r, f.id, t.code)).json().capture).toMatchObject({ teamId: s.redId });
    expect((await app.inject({ method: 'POST', url: `${G(s)}/perks/flagLock/activate`, headers: s.a, payload: { center: [0, 0], flagId: f.id } })).statusCode).toBe(201);
    const t1 = Date.now();
    await runTick(app.flags, t1 + 500);
    expect(app.flags.currentCaptures(s.gameId, { kind: 'orga' })[0]).toMatchObject({ paused: 'locked' });
    await settle(1100);
    await emit(cr.socket, 'position', { lon: 2.3505, lat: 48.85, accuracy: 5 });
    await settle();
    await runTick(app.flags, Date.now());
    expect(app.flags.currentCaptures(s.gameId, { kind: 'orga' })).toEqual([]);
    await settle();
    expect(cr.of('flag:captureEnded').at(-1)).toMatchObject({ result: 'cancelled', reason: 'left' });
    // Verrou posé avant le scan : refus avec le temps restant.
    await emit(cr.socket, 'position', { lon: 2.3501, lat: 48.85, accuracy: 5 });
    await settle(1100);
    await emit(cr.socket, 'position', { lon: 2.3501, lat: 48.85, accuracy: 5 });
    const refused = (await s.capture(s.r, f.id, t.code)).json().error;
    expect(refused.code).toBe('FLAG_LOCKED');
    expect(refused.message).toMatch(/\d+:\d\d/);
    const journal = (await app.inject({ method: 'GET', url: `${G(s)}/journal`, headers: orga })).json() as Array<{ type: string }>;
    expect(journal.map((e) => e.type)).toEqual(expect.arrayContaining(['flag_capture_started', 'flag_captured', 'flag_capture_cancelled']));
    app.flags.start();
  }, 20_000);
});
