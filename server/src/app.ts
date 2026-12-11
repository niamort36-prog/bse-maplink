import { createHash } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Config } from './config.js';
import { createDb, type Db } from './db/client.js';
import { HttpError } from './errors.js';
import { authRoutes } from './auth/routes.js';
import { healthRoutes } from './health.js';
import { gameRoutes } from './games/routes.js';
import { inviteRoutes } from './invites/routes.js';
import { playerRoutes } from './players/routes.js';
import { attachRealtime, type LiveServer } from './realtime/socket.js';
import { LiveService } from './live/service.js';
import { liveRoutes } from './live/routes.js';
import { ObjectService } from './objects/service.js';
import { objectRoutes } from './objects/routes.js';
import { ChatService } from './chat/service.js';
import { chatRoutes } from './chat/routes.js';
import { OrbatService } from './orbat/service.js';
import { orbatRoutes } from './orbat/routes.js';
import { ZoneService } from './zones/service.js';
import { zoneRoutes } from './zones/routes.js';
import { PerkService } from './perks/service.js';
import { perkRoutes } from './perks/routes.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
    config: Config;
    io: LiveServer;
    live: LiveService;
    objects: ObjectService;
    chat: ChatService;
    orbat: OrbatService;
    zones: ZoneService;
    perks: PerkService;
  }
}

export const API_PREFIX = '/api/v1';

export async function buildApp(config: Config, opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger === false ? false : { level: config.LOG_LEVEL },
    trustProxy: true,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const { db, sql } = createDb(config.DATABASE_URL);
  app.decorate('db', db);
  app.decorate('config', config);
  app.decorateRequest('principal', null);
  app.addHook('onClose', async () => {
    await sql.end();
  });

  const corsOrigins = config.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  // Méthodes explicites : @fastify/cors 11 n'autorise plus que GET/HEAD/POST par défaut.
  await app.register(cors, { origin: corsOrigins, methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] });
  // global: false → seules les routes qui le demandent sont limitées.
  // Limites de débit par session, pas par IP : sur un terrain, tout le monde partage
  // souvent la même adresse (D23, D47). Sans session, on retombe sur l'IP ; les routes
  // publiques sensibles (connexion, invitations) fixent leur propre clé.
  await app.register(rateLimit, {
    global: false,
    keyGenerator: (req) => {
      const auth = req.headers.authorization;
      return auth ? `s:${createHash('sha256').update(auth).digest('base64url').slice(0, 22)}` : `ip:${req.ip}`;
    },
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'BSE MapLink API',
        description: "API de BSE MapLink. L'app et la console consomment exactement cette API (§10).",
        version: '1.0.0',
      },
      servers: [{ url: '/' }],
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/api/docs' });

  app.setErrorHandler((err, req, reply) => {
    if (hasZodFastifySchemaValidationErrors(err)) {
      const first = err.validation[0];
      return reply.code(400).send({
        error: { code: 'VALIDATION', message: first?.message ?? 'Requête invalide.' },
      });
    }
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ error: { code: err.code, message: err.message } });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429) {
      return reply.code(429).send({ error: { code: 'RATE_LIMITED', message: 'Trop de requêtes, réessayez dans un instant.' } });
    }
    req.log.error(err);
    return reply.code(500).send({ error: { code: 'INTERNAL', message: 'Erreur interne du serveur.' } });
  });

  await app.register(
    async (v1) => {
      await v1.register(healthRoutes);
      await v1.register(authRoutes);
      await v1.register(gameRoutes);
      await v1.register(inviteRoutes);
      await v1.register(playerRoutes);
      await v1.register(liveRoutes);
      await v1.register(objectRoutes);
      await v1.register(chatRoutes);
      await v1.register(orbatRoutes);
      await v1.register(zoneRoutes);
      await v1.register(perkRoutes);
    },
    { prefix: API_PREFIX },
  );

  const live = new LiveService(app);
  app.decorate('live', live);
  app.decorate('objects', new ObjectService(app));
  app.decorate('chat', new ChatService(app));
  app.decorate('orbat', new OrbatService(app));
  app.decorate('zones', new ZoneService(app));
  const perks = new PerkService(app);
  app.decorate('perks', perks);
  // Boucle d'effets des perks (§5) : démarrée avec le serveur, arrêtée à sa fermeture.
  app.addHook('onReady', async () => perks.start());
  app.addHook('onClose', async () => perks.stop());
  app.decorate('io', attachRealtime(app, corsOrigins, live));
  return app;
}
