import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, scoreAdjustSchema, scoreboardSchema, captureFlagSchema, captureResultSchema, flagInputSchema, flagStateSchema, flagPatchSchema, flagSchema, flagTagInputSchema, flagTagSchema } from '@bse/shared';
import { requireAccount, requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';
import { requireGameOrga } from '../access/games.js';
import { HttpError } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const flagParams = gameParams.extend({ flagId: z.uuid() });
const tagParams = gameParams.extend({ tagId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

/** Mode « capture de drapeaux » (D71) : drapeaux posés par l'orga, capture par QR, QR réutilisables. */
export const flagRoutes: FastifyPluginAsyncZod = async (app) => {
  async function writableGame(principal: Parameters<typeof requireGameOrga>[1], gameId: string) {
    const game = await requireGameOrga(app.db, principal, gameId);
    if (game.status === 'ended' || game.status === 'archived') throw new HttpError(409, 'GAME_ARCHIVED', 'Partie terminée : drapeaux figés.');
  }

  app.get(
    '/games/:gameId/flags',
    {
      preHandler: requireSession,
      schema: {
        tags: ['drapeaux'],
        summary: 'Drapeaux de la partie',
        description: 'Tout le monde voit les drapeaux, leur équipe et leurs conditions, si le mode est activé. Le QR associé (`tagId`) n\'est donné qu\'aux orgas.',
        security,
        params: gameParams,
        response: { 200: z.array(flagSchema), 404: apiErrorSchema },
      },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId, { read: true });
      return app.flags.list(req.params.gameId, actor.kind === 'orga' ? actor : { kind: 'member', teamId: actor.teamId });
    },
  );

  app.post(
    '/games/:gameId/flags',
    { preHandler: requireSession, schema: { tags: ['drapeaux'], summary: 'Poser un drapeau (orga)', security, params: gameParams, body: flagInputSchema, response: { 201: flagSchema, ...errors } } },
    async (req, reply) => {
      await writableGame(req.principal, req.params.gameId);
      return reply.code(201).send(await app.flags.create(req.params.gameId, req.body as Parameters<typeof app.flags.create>[1]));
    },
  );

  app.patch(
    '/games/:gameId/flags/:flagId',
    {
      preHandler: requireSession,
      schema: {
        tags: ['drapeaux'],
        summary: 'Modifier un drapeau : équipe, verrou, conditions, QR, position (orga, à tout moment)',
        security,
        params: flagParams,
        body: flagPatchSchema,
        response: { 200: flagSchema, ...errors },
      },
    },
    async (req) => {
      await writableGame(req.principal, req.params.gameId);
      return app.flags.update(req.params.gameId, req.params.flagId, req.body);
    },
  );

  app.delete(
    '/games/:gameId/flags/:flagId',
    { preHandler: requireSession, schema: { tags: ['drapeaux'], summary: 'Retirer un drapeau (orga)', security, params: flagParams, response: { 204: z.null(), ...errors } } },
    async (req, reply) => {
      await writableGame(req.principal, req.params.gameId);
      await app.flags.remove(req.params.gameId, req.params.flagId);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/games/:gameId/flags/:flagId/capture',
    {
      preHandler: requireSession,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        tags: ['drapeaux'],
        summary: 'Capturer un drapeau en donnant le texte de son QR (joueur)',
        description:
          'Refusé si le QR n\'est pas le bon (`FLAG_CODE`), si le grade ne le permet pas (`FLAG_LEVEL`), si le drapeau est déjà à l\'équipe (`FLAG_OWN`), verrouillé par l\'orga ou un perk (`FLAG_LOCKED`, avec le temps restant), si l\'équipe ne tient pas les drapeaux qui y mènent (`FLAG_PREREQUISITES`), si une autre capture est en cours (`FLAG_BUSY`) ou, avec délai, si le joueur est hors de la zone (`FLAG_TOO_FAR`). Sans délai, `capture` est nul et le drapeau est déjà pris ; avec délai, la capture démarre (événements `flag:capture` puis `flag:captureEnded`).',
        security,
        params: flagParams,
        body: captureFlagSchema,
        response: { 200: captureResultSchema, ...errors },
      },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      if (actor.kind !== 'member') throw new HttpError(403, 'FORBIDDEN', 'Réservé aux joueurs.');
      return app.flags.capture(req.params.gameId, actor, req.params.flagId, req.body.code);
    },
  );

  app.get(
    '/games/:gameId/flag-state',
    {
      preHandler: requireSession,
      schema: {
        tags: ['drapeaux'],
        summary: 'Règles du mode, captures en cours et score',
        description: 'Grades autorisés, délai et zone de capture, score des équipes (D76, visible de tous) et captures en cours. Le nom du joueur qui capture n\'est donné qu\'à son équipe et aux orgas.',
        security,
        params: gameParams,
        response: { 200: flagStateSchema, 404: apiErrorSchema },
      },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId, { read: true });
      return {
        rules: await app.flags.rules(req.params.gameId),
        score: await app.scores.board(req.params.gameId),
        captures: app.flags.currentCaptures(req.params.gameId, actor.kind === 'orga' ? actor : { kind: 'member', teamId: actor.teamId }),
      };
    },
  );

  /* ---------- Score (D76) ---------- */

  app.post(
    '/games/:gameId/flag-score/adjust',
    {
      preHandler: requireSession,
      schema: {
        tags: ['drapeaux'],
        summary: 'Corriger le score d\'une équipe (orga) : pénalité ou bonus, avec un motif',
        description: 'Ajoute (ou retire, nombre négatif) des points. Noté au journal et visible de tous ; peut déclencher la victoire si un score à atteindre est réglé.',
        security,
        params: gameParams,
        body: scoreAdjustSchema,
        response: { 200: scoreboardSchema, ...errors },
      },
    },
    async (req) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      if (game.status === 'archived') throw new HttpError(409, 'GAME_ARCHIVED', 'Partie archivée : score figé.');
      return app.scores.adjust(game.id, req.body, req.principal?.kind === 'account' ? req.principal.accountId : null);
    },
  );

  app.post(
    '/games/:gameId/flag-score/reset',
    {
      preHandler: requireSession,
      schema: {
        tags: ['drapeaux'],
        summary: 'Remettre le score à zéro (orga) : points, temps de jeu et victoire',
        security,
        params: gameParams,
        response: { 200: scoreboardSchema, ...errors },
      },
    },
    async (req) => {
      await writableGame(req.principal, req.params.gameId);
      return app.scores.reset(req.params.gameId);
    },
  );

  /* ---------- QR réutilisables ---------- */

  app.get(
    '/games/:gameId/flag-tags',
    {
      preHandler: requireAccount,
      schema: {
        tags: ['drapeaux'],
        summary: 'QR de drapeaux des orgas de la partie',
        description: 'Ils appartiennent aux comptes, pas à la partie : un QR imprimé resservira dans toutes les parties de son orga.',
        security,
        params: gameParams,
        response: { 200: z.array(flagTagSchema), 404: apiErrorSchema },
      },
    },
    async (req) => {
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      return app.flags.tags(req.params.gameId, req.principal!.kind === 'account' ? req.principal!.accountId : undefined);
    },
  );

  app.post(
    '/games/:gameId/flag-tags',
    { preHandler: requireAccount, schema: { tags: ['drapeaux'], summary: 'Créer un QR de drapeau (à son compte)', security, params: gameParams, body: flagTagInputSchema, response: { 201: flagTagSchema, ...errors } } },
    async (req, reply) => {
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      if (req.principal?.kind !== 'account') throw new HttpError(403, 'FORBIDDEN', 'Réservé aux organisateurs.');
      return reply.code(201).send(await app.flags.createTag(req.principal.accountId, req.body.name));
    },
  );

  app.patch(
    '/games/:gameId/flag-tags/:tagId',
    { preHandler: requireAccount, schema: { tags: ['drapeaux'], summary: 'Renommer un de ses QR de drapeau', security, params: tagParams, body: flagTagInputSchema, response: { 204: z.null(), ...errors } } },
    async (req, reply) => {
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      if (req.principal?.kind !== 'account') throw new HttpError(403, 'FORBIDDEN', 'Réservé aux organisateurs.');
      await app.flags.renameTag(req.principal.accountId, req.params.tagId, req.body.name);
      return reply.code(204).send(null);
    },
  );

  app.delete(
    '/games/:gameId/flag-tags/:tagId',
    { preHandler: requireAccount, schema: { tags: ['drapeaux'], summary: 'Supprimer un de ses QR de drapeau', description: 'Les drapeaux qui s\'en servaient n\'ont plus de QR.', security, params: tagParams, response: { 204: z.null(), ...errors } } },
    async (req, reply) => {
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      if (req.principal?.kind !== 'account') throw new HttpError(403, 'FORBIDDEN', 'Réservé aux organisateurs.');
      await app.flags.deleteTag(req.principal.accountId, req.params.tagId);
      return reply.code(204).send(null);
    },
  );
};
