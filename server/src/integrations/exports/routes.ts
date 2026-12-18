import { and, asc, eq, gte, lte, type SQL } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { zipSync, strToU8 } from 'fflate';
import { apiErrorSchema, toCot, toGeoJson, toGpx, toKml, toKmlMap, type KmzOverlay, type Track } from '@bse/shared';
import { requireSession } from '../../auth/guard.js';
import { requireGameOrga } from '../../access/games.js';
import { memberships, players, positionHistory, teams } from '../../db/schema.js';
import { buildSnapshot } from '../../live/snapshot.js';
import { HttpError } from '../../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema };
/** Au-delà, on demande de filtrer (par équipe, joueur ou période). */
const MAX_TRACK_POINTS = 500_000;

const trackQuery = z.object({
  teamId: z.uuid().optional(),
  membershipId: z.uuid().optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});

/** Le XML part tel quel, sans le sérialiseur JSON (qui l'entourerait de guillemets). */
const asIs = (payload: unknown) => String(payload);

/** Nom de fichier sûr pour l'en-tête Content-Disposition. */
const fileName = (name: string, ext: string) => `${name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '_').slice(0, 60) || 'partie'}.${ext}`;

/**
 * Exports d'une partie (§10) : GeoJSON (tout), GPX (traces), KML (zones et
 * traces), CoT (positions et marqueurs, pour ATAK). Vue de l'orga : tout ce
 * que la partie contient.
 */
export const exportRoutes: FastifyPluginAsyncZod = async (app) => {
  async function tracks(gameId: string, q: z.infer<typeof trackQuery>): Promise<Track[]> {
    const where: SQL[] = [eq(positionHistory.gameId, gameId)];
    if (q.membershipId) where.push(eq(positionHistory.membershipId, q.membershipId));
    if (q.teamId) where.push(eq(memberships.teamId, q.teamId));
    if (q.from) where.push(gte(positionHistory.recordedAt, new Date(q.from)));
    if (q.to) where.push(lte(positionHistory.recordedAt, new Date(q.to)));
    const rows = await app.db
      .select({
        membershipId: positionHistory.membershipId,
        lon: positionHistory.lon,
        lat: positionHistory.lat,
        at: positionHistory.recordedAt,
        offline: positionHistory.offline,
        nickname: players.nickname,
        callsign: players.callsign,
        teamName: teams.name,
      })
      .from(positionHistory)
      .innerJoin(memberships, eq(memberships.id, positionHistory.membershipId))
      .innerJoin(players, eq(players.id, memberships.playerId))
      .leftJoin(teams, eq(teams.id, memberships.teamId))
      .where(and(...where))
      .orderBy(asc(positionHistory.membershipId), asc(positionHistory.recordedAt))
      .limit(MAX_TRACK_POINTS + 1);
    if (rows.length > MAX_TRACK_POINTS) throw new HttpError(400, 'VALIDATION', 'Trop de points : filtrez par équipe, joueur ou période.');
    const byMember = new Map<string, Track>();
    for (const r of rows) {
      let t = byMember.get(r.membershipId);
      if (!t) byMember.set(r.membershipId, (t = { membershipId: r.membershipId, name: r.callsign || r.nickname, teamName: r.teamName, points: [] }));
      t.points.push({ lon: r.lon, lat: r.lat, at: r.at.toISOString(), ...(r.offline ? { offline: true } : {}) });
    }
    return [...byMember.values()];
  }

  const teamsOf = (gameId: string) => app.db.select({ id: teams.id, name: teams.name, color: teams.color }).from(teams).where(eq(teams.gameId, gameId));

  app.get(
    '/games/:gameId/export/geojson',
    {
      preHandler: requireSession,
      schema: {
        tags: ['exports'],
        summary: 'Exporter la partie en GeoJSON',
        description: 'Couches au choix (`layers`, séparées par des virgules) : zones, objects, members (positions actuelles), tracks (historique, filtrable). Chaque élément porte `bse:layer`.',
        security,
        params: gameParams,
        querystring: trackQuery.extend({ layers: z.string().default('zones,objects,members') }),
        response: { 200: z.object({ type: z.literal('FeatureCollection'), features: z.array(z.any()) }), ...errors },
      },
    },
    async (req, reply) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      const layers = new Set(req.query.layers.split(',').map((s) => s.trim()));
      const orga = { kind: 'orga' as const };
      const snapshot = layers.has('members') ? await buildSnapshot(app.db, app.live.presence, game.id, orga) : null;
      const fc = toGeoJson({
        zones: layers.has('zones') ? await app.zones.list(game.id, orga) : [],
        objects: layers.has('objects') ? await app.objects.list(game.id, orga) : [],
        members: snapshot?.members ?? [],
        tracks: layers.has('tracks') ? await tracks(game.id, req.query) : [],
        teams: await teamsOf(game.id),
      });
      reply.header('content-type', 'application/geo+json; charset=utf-8').header('content-disposition', `attachment; filename="${fileName(game.name, 'geojson')}"`);
      return fc;
    },
  );

  app.get(
    '/games/:gameId/export/gpx',
    {
      preHandler: requireSession,
      schema: { tags: ['exports'], summary: 'Exporter les traces des joueurs en GPX', security, params: gameParams, querystring: trackQuery, response: { 200: z.string(), ...errors } },
    },
    async (req, reply) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      reply.header('content-type', 'application/gpx+xml; charset=utf-8').header('content-disposition', `attachment; filename="${fileName(game.name, 'gpx')}"`);
      return reply.serializer(asIs).send(toGpx(game.name, await tracks(game.id, req.query)));
    },
  );

  app.get(
    '/games/:gameId/export/kmz',
    {
      preHandler: requireSession,
      schema: {
        tags: ['exports'],
        summary: 'Exporter la carte de la partie en KMZ (Google Earth, map.army, ATAK…)',
        description:
          'Archive KMZ : `doc.kml` (dossiers Images, Zones, Dessins, Marqueurs, avec couleurs et styles) et les images superposées dans `files/`, calées par leurs quatre coins. Couches au choix (`layers`) : zones, objects, overlays. Vue de l\'orga.',
        security,
        params: gameParams,
        querystring: z.object({ layers: z.string().default('zones,objects,overlays') }),
        response: { 200: z.any(), ...errors },
      },
    },
    async (req, reply) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      const layers = new Set(req.query.layers.split(',').map((x) => x.trim()));
      const orga = { kind: 'orga' as const };
      const files: Record<string, Uint8Array> = {};
      const overlays: KmzOverlay[] = [];
      if (layers.has('overlays')) {
        for (const o of await app.overlays.list(game.id, { orga: true })) {
          const img = await app.overlays.image(game.id, o.id, { orga: true });
          const ext = img.mime === 'image/png' ? 'png' : img.mime === 'image/webp' ? 'webp' : 'jpg';
          const href = `files/image-${o.id.slice(0, 8)}.${ext}`;
          files[href] = new Uint8Array(img.data);
          overlays.push({ overlay: o, href });
        }
      }
      const kml = toKmlMap(game.name, {
        zones: layers.has('zones') ? await app.zones.list(game.id, orga) : [],
        objects: layers.has('objects') ? await app.objects.list(game.id, orga) : [],
        overlays,
        teams: await teamsOf(game.id),
      });
      // Images déjà compressées : rangées sans recompression.
      const zip = zipSync({ 'doc.kml': [strToU8(kml), { level: 6 }], ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [v, { level: 0 }]])) });
      reply.header('content-type', 'application/vnd.google-earth.kmz').header('content-disposition', `attachment; filename="${fileName(game.name, 'kmz')}"`);
      return reply.serializer((p: unknown) => p as string).send(Buffer.from(zip));
    },
  );

  app.get(
    '/games/:gameId/export/kml',
    {
      preHandler: requireSession,
      schema: { tags: ['exports'], summary: 'Exporter zones et traces en KML', security, params: gameParams, querystring: trackQuery, response: { 200: z.string(), ...errors } },
    },
    async (req, reply) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      const kml = toKml(game.name, { zones: await app.zones.list(game.id, { kind: 'orga' }), tracks: await tracks(game.id, req.query), teams: await teamsOf(game.id) });
      reply.header('content-type', 'application/vnd.google-earth.kml+xml; charset=utf-8').header('content-disposition', `attachment; filename="${fileName(game.name, 'kml')}"`);
      return reply.serializer(asIs).send(kml);
    },
  );

  app.get(
    '/games/:gameId/export/cot',
    {
      preHandler: requireSession,
      schema: {
        tags: ['exports'],
        summary: 'Exporter positions et marqueurs en CoT (ATAK / WinTAK)',
        description: '`perspective` = équipe vue comme amie (a-f), les autres hostiles (a-h) ; sans perspective, tout est neutre (a-n).',
        security,
        params: gameParams,
        querystring: z.object({ perspective: z.uuid().optional(), staleSec: z.coerce.number().int().min(10).max(86_400).default(300) }),
        response: { 200: z.string(), ...errors },
      },
    },
    async (req, reply) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      const orga = { kind: 'orga' as const };
      const snapshot = await buildSnapshot(app.db, app.live.presence, game.id, orga);
      const cot = toCot({ members: snapshot.members, objects: await app.objects.list(game.id, orga), teams: await teamsOf(game.id) }, req.query.perspective ?? null, new Date(), req.query.staleSec);
      reply.header('content-type', 'application/xml; charset=utf-8').header('content-disposition', `attachment; filename="${fileName(game.name, 'cot.xml')}"`);
      return reply.serializer(asIs).send(cot);
    },
  );
};
