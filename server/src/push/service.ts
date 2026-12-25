import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import type { pushTargetSchema } from '@bse/shared';
import { memberships, pushDevices, sessions } from '../db/schema.js';
import { playerRooms } from '../live/rooms.js';
import { loadUnits } from '../objects/service.js';
import { createSenders, vapidKeys, type PushMessage, type Senders } from './senders.js';

/**
 * Notifications app fermée (D144) : la même audience que le temps réel (mêmes rooms), pour ceux dont l'app n'est
 * pas ouverte. App ouverte ou en arrière-plan, elle affiche elle-même sa notification.
 */
export class PushService {
  senders: Senders;
  readonly vapidKey: string;

  constructor(private readonly app: FastifyInstance) {
    this.senders = createSenders(app.config, (what, err) => app.log.error({ err }, `notifications : ${what} illisible`));
    this.vapidKey = vapidKeys(app.config.INVITE_SECRET).publicKey;
  }

  /** L'appareil d'une session : effacé avec elle, muet dès qu'elle est révoquée. */
  async register(sessionId: string, target: z.output<typeof pushTargetSchema>): Promise<void> {
    const row = { platform: target.platform, token: target.token, keys: target.platform === 'web' ? target.keys : null, blocked: target.blocked };
    await this.app.db.insert(pushDevices).values({ sessionId, ...row }).onConflictDoUpdate({ target: pushDevices.sessionId, set: row });
  }

  /**
   * Prévient sans attendre : un service d'envoi lent ne retient jamais le jeu. `except` : rooms exclues ;
   * `from` : auteur (ni prévenu, ni montré à qui l'a bloqué) ; `urgent` : même aux apps qui semblent
   * en liaison, pour les secondes où une app vient d'être fermée.
   */
  send(gameId: string, audience: string[], message: PushMessage, opts: { except?: string[]; from?: string | null; urgent?: boolean } = {}): void {
    void this.deliver(gameId, audience, message, opts).catch((err: unknown) => this.app.log.error({ err }, 'notifications'));
  }

  async deliver(gameId: string, audience: string[], message: PushMessage, { except = [], from = null, urgent = false }: Parameters<PushService['send']>[3] = {}): Promise<void> {
    const { db, live, log } = this.app;
    const rows = await db
      .select({ device: pushDevices, m: memberships })
      .from(pushDevices)
      .innerJoin(sessions, eq(sessions.id, pushDevices.sessionId))
      .innerJoin(memberships, eq(memberships.id, sessions.membershipId))
      .where(and(eq(memberships.gameId, gameId), isNull(memberships.removedAt), isNull(sessions.revokedAt)));
    if (rows.length === 0) return;
    const units = await loadUnits(db, gameId);
    const body = message.body.length > 200 ? `${message.body.slice(0, 199)}…` : message.body;
    await Promise.all(
      rows.map(async ({ device, m }) => {
        const send = this.senders[device.platform];
        if (!send || m.id === from || (from && device.blocked.includes(from))) return;
        if (live.presence.isAttentive(m.id) && !(urgent && device.platform !== 'web')) return;
        const mine = playerRooms({ ...m, membershipId: m.id }, units);
        if (!audience.some((r) => mine.includes(r)) || except.some((r) => mine.includes(r))) return;
        try {
          if (!(await send(device, { ...message, body }))) await db.delete(pushDevices).where(and(eq(pushDevices.sessionId, device.sessionId), eq(pushDevices.token, device.token)));
        } catch (err) {
          log.warn({ err: String(err), platform: device.platform }, 'notification non envoyée');
        }
      }),
    );
  }
}
