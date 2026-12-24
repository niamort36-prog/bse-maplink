import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { cleanText, DEFAULT_RANKS, LEVEL, QUICK_GAME_HOURS, SANDBOX_DAYS, type createQuickGameSchema } from '@bse/shared';
import { games, memberships, players, ranks, teams } from '../db/schema.js';

/** Sandbox ouvert depuis une partie (D126) : même joueur, même emprise, effacé avec elle. */
interface FromGame {
  gameId: string;
  playerId: string;
}

/** Une partie à une seule équipe, sans orga, dont l'appelant est commandant. Rend son appartenance. */
export async function createGroup(
  app: FastifyInstance,
  body: Pick<z.output<typeof createQuickGameSchema>, 'nickname' | 'name'> & Partial<Pick<z.output<typeof createQuickGameSchema>, 'callsign' | 'individualRole'>>,
  kind: 'quick' | 'sandbox',
  from?: FromGame,
): Promise<string> {
  const hours = kind === 'quick' ? QUICK_GAME_HOURS : SANDBOX_DAYS * 24;
  const name = cleanText(body.name?.trim() || `${kind === 'quick' ? 'Groupe' : 'Sandbox'} de ${body.nickname}`);
  return app.db.transaction(async (tx) => {
    const [game] = await tx
      .insert(games)
      .values({
        name,
        status: 'running',
        kind,
        expiresAt: from ? null : new Date(Date.now() + hours * 3600_000),
        ...(from
          ? {
              parentGameId: from.gameId,
              bounds: sql`(select bounds from games where id = ${from.gameId})`,
              defaultBasemap: sql`(select default_basemap from games where id = ${from.gameId})`,
            }
          : {}),
      })
      .returning({ id: games.id });
    const gameId = game!.id;
    await tx.insert(ranks).values(DEFAULT_RANKS.map((r) => ({ gameId, level: r.level, label: r.label })));
    const [team] = await tx.insert(teams).values({ gameId, name, color: '#4DA3FF' }).returning({ id: teams.id });
    let playerId = from?.playerId;
    if (!playerId) {
      const [player] = await tx
        .insert(players)
        .values({ nickname: body.nickname, callsign: body.callsign, individualRole: body.individualRole })
        .returning({ id: players.id });
      playerId = player!.id;
    }
    const [m] = await tx.insert(memberships).values({ gameId, playerId, teamId: team!.id, level: LEVEL.commander }).returning({ id: memberships.id });
    return m!.id;
  });
}
