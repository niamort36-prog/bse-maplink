import { createHash } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';

/** Origines des apps emballées par Capacitor : Android (D66) et iPhone (D67). */
export const NATIVE_APP_ORIGINS = ['https://localhost', 'capacitor://localhost'];
import { routeScope, type ApiScope } from '@bse/shared';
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
import { gameSandboxRoutes } from './quick/game-sandbox.js';
import { quickRoutes } from './quick/routes.js';
import { schedulePurge } from './games/purge.js';
import { attachRealtime, type LiveServer } from './realtime/socket.js';
import { LiveService } from './live/service.js';
import { liveRoutes } from './live/routes.js';
import { ModerationService } from './moderation/service.js';
import { moderationRoutes } from './moderation/routes.js';
import { ObjectService } from './objects/service.js';
import { objectRoutes } from './objects/routes.js';
import { ChatService } from './chat/service.js';
import { chatRoutes } from './chat/routes.js';
import { OrbatService } from './orbat/service.js';
import { stanceRoutes } from './stance/routes.js';
import { StanceService } from './stance/service.js';
import { orbatRoutes } from './orbat/routes.js';
import { ZoneService } from './zones/service.js';
import { zoneRoutes } from './zones/routes.js';
import { FlagService } from './flags/service.js';
import { ScoreService } from './flags/score.js';
import { flagRoutes } from './flags/routes.js';
import { EscortService } from './escort/service.js';
import { escortRoutes } from './escort/routes.js';
import { RushService } from './rush/service.js';
import { BrService } from './br/service.js';
import { CommandService } from './command/service.js';
import { commandRoutes } from './command/routes.js';
import { rushRoutes } from './rush/routes.js';
import { brRoutes } from './br/routes.js';
import { OverlayService } from './overlays/service.js';
import { overlayRoutes } from './overlays/routes.js';
import { MortarService, type BsmFetch } from './mortar/service.js';
import { mortarRoutes } from './mortar/routes.js';
import { medicRoutes } from './medic/routes.js';
import { MedicService } from './medic/service.js';
import { PerkService } from './perks/service.js';
import { perkRoutes } from './perks/routes.js';
import { DroneService } from './drones/service.js';
import { droneRoutes } from './drones/routes.js';
import { meshRoutes } from './mesh/routes.js';
import { refereeRoutes } from './referee/routes.js';
import { missionRoutes } from './missions/routes.js';
import { MissionService } from './missions/service.js';
import { terrainRoutes } from './terrains/routes.js';
import { TerrainService } from './terrains/service.js';
import { startDroneMqtt } from './drones/mqtt.js';
import { adminRoutes } from './admin/routes.js';
import { EventBus } from './integrations/bus.js';
import { WebhookService } from './integrations/webhooks/service.js';
import { webhookRoutes } from './integrations/webhooks/routes.js';
import { exportRoutes } from './integrations/exports/routes.js';
import { externalRefRoutes } from './integrations/refs/routes.js';
import { PushService } from './push/service.js';
import { createMailer, type SendMail } from './auth/mail.js';
import { replayRoutes } from './replay/routes.js';
import { ReplayService } from './replay/service.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
    config: Config;
    /** Envoi d'e-mails ; null si SMTP_URL est vide. */
    mail: SendMail | null;
    /** Notifications app fermée (D144). */
    push: PushService;
    io: LiveServer;
    live: LiveService;
    objects: ObjectService;
    moderation: ModerationService;
    chat: ChatService;
    orbat: OrbatService;
    stances: StanceService;
    zones: ZoneService;
    flags: FlagService;
    scores: ScoreService;
    escort: EscortService;
    rush: RushService;
    br: BrService;
    command: CommandService;
    mortars: MortarService;
    medic: MedicService;
    bus: EventBus;
    webhooks: WebhookService;
    replay: ReplayService;
    perks: PerkService;
    drones: DroneService;
    missions: MissionService;
    terrains: TerrainService;
    overlays: OverlayService;
  }
}

export const API_PREFIX = '/api/v1';

export async function buildApp(config: Config, opts: { logger?: boolean; /** Lecture de BravoSierraMortar remplacée (tests). */ bsmFetch?: BsmFetch } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger === false ? false : { level: config.LOG_LEVEL },
    trustProxy: true,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const { db, sql } = createDb(config.DATABASE_URL);
  app.decorate('db', db);
  app.decorate('config', config);
  app.decorate('mail', createMailer(config));
  app.decorateRequest('principal', null);
  app.addHook('onClose', async () => {
    await sql.end();
  });

  // Droit exigé des clés API, déduit du tag OpenAPI et de la méthode (§10, D48).
  app.addHook('onRoute', (route) => {
    const config = ((route as { config?: object }).config ??= {}) as { apiScope?: ApiScope | null };
    if (config.apiScope === undefined) {
      const method = Array.isArray(route.method) ? route.method[0]! : route.method;
      config.apiScope = routeScope((route.schema as { tags?: string[] } | undefined)?.tags, method);
    }
  });

  // Les apps Capacitor ont une origine fixe, quel que soit le serveur : https://localhost
  // (Android, D66), capacitor://localhost (iPhone, D67). Sans risque : l'API s'authentifie
  // par jeton, jamais par cookie.
  const corsOrigins = [...new Set([...config.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean), ...NATIVE_APP_ORIGINS])];
  // Méthodes explicites : @fastify/cors 11 n'autorise plus que GET/HEAD/POST par défaut.
  // Content-Disposition exposé : la console lit le nom des fichiers d'export (§10).
  await app.register(cors, { origin: corsOrigins, methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'], exposedHeaders: ['content-disposition'] });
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
    // Requête mal formée refusée par Fastify (JSON vide ou illisible, corps trop gros…) : faute du client, pas du serveur.
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: { code: 'VALIDATION', message: 'Requête invalide.' } });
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
      await v1.register(quickRoutes);
      await v1.register(gameSandboxRoutes);
      await v1.register(liveRoutes);
      await v1.register(objectRoutes);
      await v1.register(overlayRoutes);
      await v1.register(chatRoutes);
      await v1.register(moderationRoutes);
      await v1.register(orbatRoutes);
      await v1.register(stanceRoutes);
      await v1.register(zoneRoutes);
      await v1.register(flagRoutes);
      await v1.register(escortRoutes);
      await v1.register(rushRoutes);
      await v1.register(brRoutes);
      await v1.register(commandRoutes);
      await v1.register(mortarRoutes);
      await v1.register(medicRoutes);
      await v1.register(perkRoutes);
      await v1.register(droneRoutes);
      await v1.register(meshRoutes);
      await v1.register(refereeRoutes);
      await v1.register(missionRoutes);
      await v1.register(terrainRoutes);
      await v1.register(adminRoutes);
      await v1.register(webhookRoutes);
      await v1.register(exportRoutes);
      await v1.register(externalRefRoutes);
      await v1.register(replayRoutes);
    },
    { prefix: API_PREFIX },
  );

  const live = new LiveService(app);
  app.decorate('live', live);
  app.decorate('push', new PushService(app));
  app.decorate('objects', new ObjectService(app));
  app.decorate('moderation', new ModerationService(app));
  app.decorate('chat', new ChatService(app));
  // Missions (D120) : départs automatiques et durées limitées.
  const missionsSvc = new MissionService(app);
  app.decorate('missions', missionsSvc);
  app.addHook('onReady', async () => missionsSvc.start());
  app.addHook('onClose', async () => missionsSvc.stop());
  app.decorate('terrains', new TerrainService(app));
  app.decorate('overlays', new OverlayService(app));
  app.decorate('orbat', new OrbatService(app));
  app.decorate('stances', new StanceService(app));
  app.decorate('zones', new ZoneService(app));
  const flagsSvc = new FlagService(app);
  app.decorate('flags', flagsSvc);
  // Boucle des captures avec délai (D72).
  app.addHook('onReady', async () => flagsSvc.start());
  app.addHook('onClose', async () => flagsSvc.stop());
  // Score de la capture de drapeaux (D76) : points de tenue chaque seconde.
  const scores = new ScoreService(app);
  app.decorate('scores', scores);
  app.addHook('onReady', async () => scores.start());
  app.addHook('onClose', async () => scores.stop());
  // Escorte (D77) : avancement de l'escorté chaque seconde.
  const escort = new EscortService(app);
  app.decorate('escort', escort);
  app.addHook('onReady', async () => escort.start());
  app.addHook('onClose', async () => escort.stop());
  // Économie de perks (D88).
  app.decorate('command', new CommandService(app));
  // Ruée (D87) : barres de capture chaque seconde.
  const rush = new RushService(app);
  app.decorate('rush', rush);
  app.addHook('onReady', async () => rush.start());
  app.addHook('onClose', async () => rush.stop());
  // Battle Royale (D99) : zone, temps hors zone et éliminations chaque seconde.
  const br = new BrService(app);
  app.decorate('br', br);
  app.addHook('onReady', async () => br.start());
  app.addHook('onClose', async () => br.stop());
  // BravoSierraMortar (D79) : lecture des sessions liées et impacts.
  const mortars = new MortarService(app, opts.bsmFetch);
  app.decorate('mortars', mortars);
  app.decorate('medic', new MedicService(app));
  app.addHook('onReady', async () => mortars.start());
  app.addHook('onClose', async () => mortars.stop());
  // Connecteurs (§10) : le cœur publie sur le bus, chaque connecteur s'y abonne.
  const bus = new EventBus();
  app.decorate('bus', bus);
  const hooks = new WebhookService(app);
  app.decorate('webhooks', hooks);
  bus.subscribe(hooks.onEvent);
  app.addHook('onClose', async () => hooks.close());
  app.decorate('replay', new ReplayService(app));
  const perks = new PerkService(app);
  app.decorate('perks', perks);
  // Boucle d'effets des perks (§5) : démarrée avec le serveur, arrêtée à sa fermeture.
  app.addHook('onReady', async () => perks.start());
  app.addHook('onClose', async () => perks.stop());
  // Drones (D65) : état des flux vidéo auprès de MediaMTX, et MQTT de DJI Pilot 2.
  const dronesSvc = new DroneService(app);
  app.decorate('drones', dronesSvc);
  let stopMqtt: (() => Promise<void>) | null = null;
  app.addHook('onReady', async () => {
    dronesSvc.start();
    if (config.MQTT_PORT > 0) stopMqtt = await startDroneMqtt(app, config.MQTT_PORT);
  });
  app.addHook('onClose', async () => {
    dronesSvc.stop();
    await stopMqtt?.();
  });
  app.decorate('io', attachRealtime(app, corsOrigins, live));
  // Sorties rapides échues et parties passé leur durée de conservation (§9, D68).
  schedulePurge(app);
  return app;
}
