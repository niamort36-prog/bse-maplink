import { Server, type Socket } from 'socket.io';
import type { FastifyInstance } from 'fastify';
import { COMMAND_MAX_LEVEL, playerStatusSchema, type Ack, type ClientEvents, type ServerEvents } from '@bse/shared';
import { resolveToken, type Principal } from '../auth/sessions.js';
import { isGameOrga } from '../access/games.js';
import { HttpError } from '../errors.js';
import { rooms } from '../live/rooms.js';
import { buildSnapshot } from '../live/snapshot.js';
import { loadUnits } from '../objects/service.js';
import type { LiveService } from '../live/service.js';

/**
 * Temps réel (§7, DECISIONS D3). Les rooms SONT le cloisonnement : voir
 * live/rooms.ts. Chaque événement entrant passe par LiveService, le même
 * chemin que l'API REST.
 */
interface SocketData {
  principal: Principal;
}
type LiveSocket = Socket<ClientEvents, ServerEvents, Record<string, never>, SocketData>;
export type LiveServer = Server<ClientEvents, ServerEvents, Record<string, never>, SocketData>;

function reply(ack: Ack | undefined, err?: unknown) {
  if (!ack) return;
  if (!err) return ack({ ok: true });
  if (err instanceof HttpError) return ack({ ok: false, code: err.code, message: err.message });
  return ack({ ok: false, code: 'VALIDATION', message: 'Donnée invalide.' });
}

export function attachRealtime(app: FastifyInstance, corsOrigins: string[], live: LiveService): LiveServer {
  const io: LiveServer = new Server(app.server, {
    path: '/realtime',
    cors: { origin: corsOrigins },
    // Réseau de terrain instable : on tolère des silences plus longs avant de déclarer la coupure.
    pingInterval: 20_000,
    pingTimeout: 25_000,
  });

  io.use(async (socket, next) => {
    const token = typeof socket.handshake.auth.token === 'string' ? socket.handshake.auth.token : null;
    let principal: Principal | null;
    try {
      principal = token ? await resolveToken(app.db, token) : null;
    } catch (err) {
      // Base en panne un instant (D130) : ni plantage du serveur, ni refus (Socket.IO ne réessaie pas
      // après un refus). La liaison coupée, le client revient de lui-même.
      app.log.error(err);
      return socket.conn.close();
    }
    if (!principal) return next(new Error('UNAUTHENTICATED'));
    // Clé API : le temps réel demande le droit « live:read » (§10).
    if (principal.kind === 'account' && principal.apiKey && !principal.apiKey.scopes.includes('live:read')) return next(new Error('API_SCOPE'));
    socket.data.principal = principal;
    next();
  });

  io.on('connection', (socket: LiveSocket) => {
    const p = socket.data.principal;
    // Tous les gestionnaires sont branchés AVANT le moindre await : un message
    // envoyé par le client juste après sa connexion ne doit pas se perdre.
    if (p.kind === 'player') onPlayer(socket, p);
    else onOrga(socket, p);
    socket.emit('hello', { serverTime: new Date().toISOString() });
  });

  function onPlayer(socket: LiveSocket, p: Extract<Principal, { kind: 'player' }>) {
    const sender = { membershipId: p.membershipId, gameId: p.gameId, teamId: p.teamId, marshal: p.marshal, marshalVisible: p.marshalVisible };
    // Marshall (D93) : la vue omnisciente de l'orga, en lecture seule.
    const viewer = p.marshal ? ({ kind: 'orga' } as const) : { kind: 'player' as const, teamId: p.teamId, membershipId: p.membershipId };
    const sendSnapshot = async () => socket.emit('snapshot', await buildSnapshot(app.db, live.presence, p.gameId, viewer));

    socket.on('position', (input, ack) => {
      live.recordPosition(sender, input).then(() => reply(ack), (err: unknown) => reply(ack, err));
    });
    socket.on('position:backlog', (input, ack) => {
      live.recordBacklog(sender, input).then(() => reply(ack), (err: unknown) => reply(ack, err));
    });
    socket.on('status', (input, ack) => {
      const parsed = playerStatusSchema.safeParse(input?.status);
      if (!parsed.success) return reply(ack, new HttpError(400, 'VALIDATION', 'Statut inconnu.'));
      live.setStatus(sender, parsed.data).then(() => reply(ack), (err: unknown) => reply(ack, err));
    });
    socket.on('mesh:relay', (input, ack) => {
      live.recordRelayed(sender, input).then(() => reply(ack), (err: unknown) => reply(ack, err));
    });
    socket.on('sync', (_input, ack) => {
      sendSnapshot().then(() => reply(ack), (err: unknown) => reply(ack, err));
    });
    socket.on('orga:watch', (_input, ack) => reply(ack, new HttpError(403, 'FORBIDDEN', 'Réservé aux organisateurs.')));
    socket.on('disconnect', () => {
      if (live.presence.disconnect(p.membershipId)) live.presenceChanged(sender, false);
    });

    if (live.presence.connect(p.membershipId)) live.presenceChanged(sender, true);
    // Rooms d'unité : la sienne et toutes ses unités parentes (« mon escouade » d'un capitaine couvre ses groupes).
    const unitRooms = async () => {
      if (!p.unitId) return [];
      const parentOf = new Map((await loadUnits(app.db, p.gameId)).map((u) => [u.id, u.parentId]));
      const chain: string[] = [];
      for (let id: string | null | undefined = p.unitId; id && !chain.includes(rooms.unit(id)); id = parentOf.get(id)) chain.push(rooms.unit(id));
      return chain;
    };
    void unitRooms()
      .then((unitList) => socket.join([
          rooms.game(p.gameId),
          rooms.player(p.membershipId),
          ...(p.teamId ? [rooms.team(p.teamId)] : []),
          ...(p.teamId && p.level <= COMMAND_MAX_LEVEL ? [rooms.command(p.teamId)] : []),
          ...(p.marshal ? [rooms.orga(p.gameId), rooms.marshal(p.gameId)] : []),
          ...unitList,
        ]))
      .then(sendSnapshot)
      .catch((err: unknown) => {
        // Sans ses rooms, il resterait « en ligne » sans rien recevoir : on coupe, il revient.
        app.log.error(err);
        socket.conn.close();
      });
  }

  function onOrga(socket: LiveSocket, p: Principal) {
    // Rejoint explicitement la vue omnisciente d'une partie dont il est orga.
    socket.on('orga:watch', (input, ack) => {
      const gameId = typeof input?.gameId === 'string' ? input.gameId : '';
      void (async () => {
        const keyGames = p.kind === 'account' ? p.apiKey?.gameIds : null;
        if (!gameId || (keyGames && !keyGames.includes(gameId)) || !(await isGameOrga(app.db, p, gameId).catch(() => false))) {
          return reply(ack, new HttpError(404, 'NOT_FOUND', 'Partie introuvable.'));
        }
        await socket.join([rooms.game(gameId), rooms.orga(gameId)]);
        socket.emit('snapshot', await buildSnapshot(app.db, live.presence, gameId, { kind: 'orga' }));
        reply(ack);
      })().catch((err: unknown) => reply(ack, err));
    });
    for (const event of ['position', 'status', 'sync'] as const) {
      socket.on(event, (_input: unknown, ack?: Ack) => reply(ack, new HttpError(403, 'FORBIDDEN', 'Réservé aux joueurs.')));
    }
  }

  app.addHook('onClose', async () => {
    await new Promise<void>((resolve) => io.close(() => resolve()));
  });
  return io;
}
