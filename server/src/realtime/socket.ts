import { Server } from 'socket.io';
import type { FastifyInstance } from 'fastify';
import { resolveToken, type Principal } from '../auth/sessions.js';

/**
 * Temps réel (§7, DECISIONS D3). Les rooms SONT le cloisonnement : une donnée
 * n'est émise que dans la room autorisée à la voir. Aucune donnée n'est
 * filtrée côté client.
 *
 *   game:<id>:orga   orgas de la partie (vue omnisciente)
 *   team:<id>        membres d'une équipe
 *   player:<id>      un joueur (messages privés, alertes ciblées)
 */
export const rooms = {
  orga: (gameId: string) => `game:${gameId}:orga`,
  team: (teamId: string) => `team:${teamId}`,
  player: (membershipId: string) => `player:${membershipId}`,
};

declare module 'socket.io' {
  interface SocketData {
    principal: Principal;
  }
}

export function attachRealtime(app: FastifyInstance, corsOrigins: string[]): Server {
  const io = new Server(app.server, {
    path: '/realtime',
    cors: { origin: corsOrigins },
  });

  io.use(async (socket, next) => {
    const token = typeof socket.handshake.auth.token === 'string' ? socket.handshake.auth.token : null;
    const principal = token ? await resolveToken(app.db, token) : null;
    if (!principal) return next(new Error('UNAUTHENTICATED'));
    socket.data.principal = principal;
    next();
  });

  io.on('connection', async (socket) => {
    const p = socket.data.principal;
    if (p.kind === 'player') {
      await socket.join(rooms.player(p.membershipId));
      if (p.teamId) await socket.join(rooms.team(p.teamId));
    }
    // Les orgas rejoignent la room d'une partie explicitement (phase 3),
    // après vérification qu'ils en sont bien orga.
    socket.emit('hello', { serverTime: new Date().toISOString() });
  });

  app.addHook('onClose', async () => {
    await new Promise<void>((resolve) => io.close(() => resolve()));
  });
  return io;
}
