import type { FastifyInstance } from 'fastify';
import { JOURNAL_WEBHOOK_EVENT, type JournalEntry } from '@bse/shared';
import { eventLog } from '../db/schema.js';
import { rooms } from './rooms.js';

type NewEvent = typeof eventLog.$inferInsert;

/**
 * Journal d'événements (§3.7) : enregistré pour le replay et poussé en direct
 * aux orgas de la partie. Les joueurs n'y ont pas accès.
 */
export async function logEvent(app: FastifyInstance, event: NewEvent): Promise<JournalEntry> {
  const [row] = await app.db.insert(eventLog).values(event).returning();
  const entry: JournalEntry = {
    id: row!.id,
    type: row!.type,
    payload: row!.payload,
    occurredAt: row!.occurredAt.toISOString(),
    isKeyEvent: row!.isKeyEvent,
  };
  app.io?.to(rooms.orga(event.gameId)).emit('journal:new', entry);
  const pub = JOURNAL_WEBHOOK_EVENT[entry.type];
  if (pub) app.bus?.publish(event.gameId, pub, entry.payload as Record<string, unknown>, entry.occurredAt);
  return entry;
}
