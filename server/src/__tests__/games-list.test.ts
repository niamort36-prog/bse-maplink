import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { newOrga, testApp, type Headers } from './helpers.js';
import { superadmin } from './helpers-admin.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});
afterAll(async () => app.close());

describe('liste des parties de la console', () => {
  it('un orga ne voit que les siennes ; le super-admin toutes, ou les siennes seulement avec scope=mine', async () => {
    const a = await newOrga(app);
    const b = await newOrga(app);
    const chef = await superadmin(app);
    const create = async (h: Headers, name: string) => (await app.inject({ method: 'POST', url: '/api/v1/games', headers: h, payload: { name } })).json().id as string;
    const ga = await create(a, 'Partie de A');
    const gb = await create(b, 'Partie de B');
    const gc = await create(chef, 'Partie du chef');
    const ids = async (h: Headers, q = '') => ((await app.inject({ method: 'GET', url: `/api/v1/games${q}`, headers: h })).json() as Array<{ id: string }>).map((g) => g.id);

    expect(await ids(a)).toEqual([ga]);
    expect(await ids(a, '?scope=all')).toEqual([ga]);
    const all = await ids(chef);
    expect(all).toEqual(expect.arrayContaining([ga, gb, gc]));
    expect(await ids(chef, '?scope=mine')).toEqual([gc]);
  });
});
