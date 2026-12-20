import { and, desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ChatActor, ContentReport, CreateReport } from '@bse/shared';
import { contentReports, memberships, players } from '../db/schema.js';
import { HttpError, notFound } from '../errors.js';
import { rooms } from '../live/rooms.js';
import { removeMember } from '../live/removal.js';

type Row = typeof contentReports.$inferSelect;

const toReport = (r: Row): ContentReport => ({
  id: r.id,
  gameId: r.gameId,
  kind: r.kind as ContentReport['kind'],
  targetId: r.targetId,
  reason: r.reason as ContentReport['reason'],
  comment: r.comment,
  excerpt: r.excerpt,
  reporterName: r.reporterName,
  targetMembershipId: r.targetMembershipId,
  targetName: r.targetName,
  createdAt: r.createdAt.toISOString(),
  resolvedAt: r.resolvedAt?.toISOString() ?? null,
  action: (r.action as ContentReport['action']) ?? null,
});

/**
 * Signalements des contenus des joueurs (règle Apple 1.2, D108). Un joueur ne signale que ce qu'il voit ;
 * l'orga reçoit le signalement en direct (jamais le Marshall : l'extrait peut venir du chat d'une équipe)
 * et retire le contenu, retire le joueur ou classe sans suite.
 */
export class ModerationService {
  constructor(private readonly app: FastifyInstance) {}

  private get db() {
    return this.app.db;
  }

  private async nameOf(membershipId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ name: sql<string>`coalesce(${players.callsign}, ${players.nickname})` })
      .from(memberships)
      .innerJoin(players, eq(players.id, memberships.playerId))
      .where(eq(memberships.id, membershipId));
    return row?.name ?? null;
  }

  async report(gameId: string, actor: ChatActor, input: Required<CreateReport>): Promise<ContentReport> {
    let excerpt = '';
    let target: string | null = null;
    if (input.kind === 'message') {
      const m = await this.app.chat.visible(gameId, input.targetId, actor);
      if (!m) throw notFound('Message introuvable.');
      excerpt = m.body;
      target = m.senderMembershipId;
    } else if (input.kind === 'object') {
      const o = await this.app.objects.visible(gameId, input.targetId, actor.kind === 'member' ? actor : { kind: 'orga' });
      if (!o) throw notFound('Élément introuvable.');
      excerpt = [o.label, o.comment].filter(Boolean).join(' — ') || o.kind;
      target = o.ownerMembershipId;
    } else {
      const [m] = await this.db
        .select({ id: memberships.id })
        .from(memberships)
        .where(and(eq(memberships.id, input.targetId), eq(memberships.gameId, gameId)));
      if (!m) throw notFound('Joueur introuvable.');
      target = m.id;
    }
    if (actor.kind === 'member' && target === actor.membershipId) {
      throw new HttpError(400, 'VALIDATION', 'Vous ne pouvez pas vous signaler vous-même.');
    }
    const targetName = target ? await this.nameOf(target) : null;
    if (input.kind === 'player') excerpt = targetName ?? '';
    const [row] = await this.db
      .insert(contentReports)
      .values({
        gameId,
        kind: input.kind,
        targetId: input.targetId,
        reason: input.reason,
        comment: input.comment,
        excerpt: excerpt.slice(0, 500),
        reporterMembershipId: actor.kind === 'member' ? actor.membershipId : null,
        reporterName: actor.kind === 'member' ? ((await this.nameOf(actor.membershipId)) ?? '?') : 'Orga',
        targetMembershipId: target,
        targetName,
      })
      .returning();
    const report = toReport(row!);
    this.app.io.to(rooms.orga(gameId)).except(rooms.marshal(gameId)).emit('report:new', report);
    return report;
  }

  async list(gameId: string): Promise<ContentReport[]> {
    const rows = await this.db.select().from(contentReports).where(eq(contentReports.gameId, gameId)).orderBy(desc(contentReports.createdAt)).limit(500);
    return rows.map(toReport);
  }

  /** L'orga traite un signalement : retirer le contenu, retirer le joueur ou classer sans suite. */
  async resolve(gameId: string, id: string, action: 'removed' | 'player_removed' | 'dismissed', accountId: string | null): Promise<ContentReport> {
    const [r] = await this.db.select().from(contentReports).where(and(eq(contentReports.id, id), eq(contentReports.gameId, gameId)));
    if (!r) throw notFound('Signalement introuvable.');
    if (action === 'removed') {
      if (r.kind === 'message') await this.app.chat.redact(gameId, r.targetId);
      else if (r.kind === 'object') await this.app.objects.remove(gameId, r.targetId, { kind: 'orga' }, accountId).catch(() => {});
      else throw new HttpError(400, 'VALIDATION', 'Un joueur se retire de la partie, pas comme un contenu.');
    }
    if (action === 'player_removed') {
      if (!r.targetMembershipId) throw new HttpError(400, 'VALIDATION', 'Ce contenu n\'a pas d\'auteur joueur.');
      await removeMember(this.app, gameId, r.targetMembershipId, 'player_removed');
    }
    // Les autres signalements du même contenu sont réglés du même coup.
    const rows = await this.db
      .update(contentReports)
      .set({ resolvedAt: new Date(), action })
      .where(and(eq(contentReports.gameId, gameId), eq(contentReports.targetId, r.targetId), sql`${contentReports.resolvedAt} is null`))
      .returning();
    for (const row of rows) this.app.io.to(rooms.orga(gameId)).except(rooms.marshal(gameId)).emit('report:new', toReport(row));
    const [after] = await this.db.select().from(contentReports).where(eq(contentReports.id, id));
    return toReport(after!);
  }
}
