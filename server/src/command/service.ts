import { and, desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { commandRulesOf, type CommandEntry, type CommandReason, type CommandRules, type CommandSource, type CommandState } from '@bse/shared';
import { commandLedger, games, teams } from '../db/schema.js';
import { logEvent } from '../live/journal.js';
import { rooms } from '../live/rooms.js';

type Viewer = { kind: 'orga' } | { kind: 'member'; teamId: string | null };
type Db = FastifyInstance['db'];
/** Transaction Drizzle ou base : `spend` s'écrit dans la transaction du lancement de perk. */
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0] | Db;

const toEntry = (r: typeof commandLedger.$inferSelect): CommandEntry => ({
  id: r.id,
  teamId: r.teamId,
  delta: r.delta,
  reason: r.reason as CommandReason,
  detail: r.detail,
  at: r.at.toISOString(),
});

/**
 * Économie de perks (D88) : points de commandement gagnés aux objectifs,
 * dépensés en perks, ajustés par l'orga. Seul ce service écrit au registre.
 */
export class CommandService {
  constructor(private readonly app: FastifyInstance) {}

  private get db() {
    return this.app.db;
  }

  async rules(gameId: string, db: Tx = this.db): Promise<CommandRules> {
    const [g] = await db.select({ settings: games.settings }).from(games).where(eq(games.id, gameId));
    return commandRulesOf((g?.settings as { commandRules?: unknown } | null)?.commandRules);
  }

  async balance(gameId: string, teamId: string, db: Tx = this.db, rules?: CommandRules): Promise<number> {
    const r = rules ?? (await this.rules(gameId, db));
    const [s] = await db
      .select({ sum: sql<number>`coalesce(sum(${commandLedger.delta}), 0)::int` })
      .from(commandLedger)
      .where(and(eq(commandLedger.gameId, gameId), eq(commandLedger.teamId, teamId)));
    return r.startPoints + Number(s?.sum ?? 0);
  }

  async state(gameId: string, viewer: Viewer): Promise<CommandState> {
    const rules = await this.rules(gameId);
    const teamIds = (await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId))).map((t) => t.id);
    const visible = viewer.kind === 'orga' ? teamIds : teamIds.filter((id) => id === viewer.teamId);
    const balances = await Promise.all(visible.map(async (teamId) => ({ teamId, points: await this.balance(gameId, teamId, this.db, rules) })));
    const rows = visible.length
      ? await this.db
          .select()
          .from(commandLedger)
          .where(and(eq(commandLedger.gameId, gameId), viewer.kind === 'orga' ? undefined : eq(commandLedger.teamId, visible[0]!)))
          .orderBy(desc(commandLedger.at))
          .limit(50)
      : [];
    return { enabled: rules.enabled, costs: rules.costs, spendLevels: rules.spendLevels, balances, ledger: rows.map(toEntry) };
  }

  /** Un mouvement : registre, journal (replay), et chacun reçoit son nouvel état. */
  private async record(gameId: string, teamId: string, delta: number, reason: CommandReason, detail: string, now: number, db: Tx = this.db): Promise<void> {
    const [row] = await db.insert(commandLedger).values({ gameId, teamId, delta, reason, detail, at: new Date(now) }).returning();
    const balance = await this.balance(gameId, teamId, db);
    await logEvent(this.app, { gameId, type: 'command_points', payload: { teamId, delta, reason, detail, balance }, visibleToTeamIds: [teamId], occurredAt: new Date(now) });
    this.notify(gameId, teamId, toEntry(row!), balance);
  }

  private notify(gameId: string, teamId: string, entry: CommandEntry | null, balance: number) {
    this.app.io?.to([rooms.team(teamId), rooms.orga(gameId)]).emit('command:update', { gameId, teamId, points: balance, entry });
  }

  /** Objectif atteint : l'équipe gagne les points réglés pour cette source (rien si l'économie est coupée). */
  async award(gameId: string, teamId: string, source: CommandSource, now = Date.now(), detail = ''): Promise<void> {
    const rules = await this.rules(gameId);
    const pts = rules.rewards[source];
    if (!rules.enabled || !pts) return;
    await this.record(gameId, teamId, pts, source, detail, now);
  }

  /**
   * Dépense pour un perk, dans la transaction du lancement (D88). Le solde est
   * relu sous verrou de l'équipe : deux lancements simultanés ne passent pas sous zéro.
   */
  async spend(tx: Tx, gameId: string, teamId: string, cost: number, perkId: string, now: number): Promise<number | null> {
    await tx.execute(sql`select 1 from ${teams} where ${teams.id} = ${teamId} for update`);
    const balance = await this.balance(gameId, teamId, tx);
    if (balance < cost) return null;
    if (cost > 0) await tx.insert(commandLedger).values({ gameId, teamId, delta: -cost, reason: 'perk', detail: perkId, at: new Date(now) });
    return balance - cost;
  }

  /** Après la transaction du lancement : journal et diffusion de la dépense. */
  async spent(gameId: string, teamId: string, cost: number, perkId: string, balance: number, now: number): Promise<void> {
    if (cost <= 0) return;
    await logEvent(this.app, { gameId, type: 'command_points', payload: { teamId, delta: -cost, reason: 'perk', detail: perkId, balance }, visibleToTeamIds: [teamId], occurredAt: new Date(now) });
    const [row] = await this.db
      .select()
      .from(commandLedger)
      .where(and(eq(commandLedger.gameId, gameId), eq(commandLedger.teamId, teamId), eq(commandLedger.reason, 'perk')))
      .orderBy(desc(commandLedger.at))
      .limit(1);
    this.notify(gameId, teamId, row ? toEntry(row) : null, balance);
  }

  /** Ajout ou retrait à la main par l'orga (autres moyens de gagner des points). */
  async adjust(gameId: string, teamId: string, delta: number, note: string): Promise<void> {
    await this.record(gameId, teamId, delta, 'orga', note, Date.now());
  }

  /** Règles changées : chacun relit son état (prix, soldes de départ). */
  async changed(gameId: string): Promise<void> {
    this.app.io?.to(rooms.game(gameId)).emit('command:changed');
  }
}
