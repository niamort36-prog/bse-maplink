import { EventEmitter } from 'node:events';
import type { WebhookEvent } from '@bse/shared';

/** Événement public d'une partie, tel que le voit un connecteur (§10). */
export interface BusEvent {
  gameId: string;
  type: WebhookEvent;
  occurredAt: string;
  data: Record<string, unknown>;
}

/**
 * Bus d'événements des connecteurs (§10) : le cœur publie, les connecteurs
 * (webhooks aujourd'hui, ATAK ou Meshtastic demain) s'abonnent. Un abonné qui
 * plante ne gêne ni le cœur ni les autres abonnés.
 */
export class EventBus {
  private readonly emitter = new EventEmitter();

  publish(gameId: string, type: WebhookEvent, data: Record<string, unknown>, occurredAt = new Date().toISOString()): void {
    const event: BusEvent = { gameId, type, occurredAt, data };
    for (const listener of this.emitter.listeners('event')) {
      try {
        void Promise.resolve((listener as (e: BusEvent) => unknown)(event)).catch(() => {});
      } catch {
        // Un connecteur défaillant ne remonte jamais jusqu'au cœur.
      }
    }
  }

  subscribe(listener: (e: BusEvent) => unknown): () => void {
    this.emitter.on('event', listener);
    return () => this.emitter.off('event', listener);
  }
}
