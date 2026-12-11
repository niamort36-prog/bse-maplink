import type { FastifyInstance } from 'fastify';
import type { JournalEntry } from '@bse/shared';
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
  return entry;
}
