import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Webhook, WebhookEvent, WebhookInput, WebhookPayload } from '@bse/shared';
import { webhookInputSchema, webhookPatchSchema } from '@bse/shared';
import { webhooks } from '../../db/schema.js';
import { HttpError, notFound } from '../../errors.js';
import type { BusEvent } from '../bus.js';
import { sign } from './sign.js';
import { unsafeTarget } from './ssrf.js';

type Row = typeof webhooks.$inferSelect;
const toWebhook = (r: Row): Webhook => ({
  id: r.id,
  gameId: r.gameId,
  url: r.url,
  events: r.events as WebhookEvent[],
  active: r.active,
  createdAt: r.createdAt.toISOString(),
  lastStatus: r.lastStatus,
  lastError: r.lastError,
  lastDeliveryAt: r.lastDeliveryAt?.toISOString() ?? null,
  failures: r.failures,
});

const TIMEOUT_MS = 5_000;
/** Nouveaux essais après un échec (réseau, 5xx, 429). */
const RETRY_DELAYS_MS = [2_000, 15_000, 60_000];
/** Échecs consécutifs avant désactivation automatique. */
const MAX_FAILURES = 50;
/** Webhooks d'une partie gardés en mémoire peu de temps : publier ne coûte presque rien. */
const CACHE_MS = 5_000;

/**
 * Webhooks sortants (§10) : premier connecteur branché sur le bus. Chaque
 * événement choisi part en POST JSON signé ; les échecs sont retentés, puis
 * comptés ; un webhook qui échoue trop longtemps se désactive.
 */
export class WebhookService {
  private cache = new Map<string, { at: number; rows: Row[] }>();
  private timers = new Set<NodeJS.Timeout>();
  private closed = false;

  constructor(private readonly app: FastifyInstance) {}

  private get allowPrivate() {
    return this.app.config.WEBHOOK_ALLOW_PRIVATE;
  }

  close() {
    this.closed = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  async list(gameId: string): Promise<Webhook[]> {
    return (await this.app.db.select().from(webhooks).where(eq(webhooks.gameId, gameId)).orderBy(webhooks.createdAt)).map(toWebhook);
  }

  private async check(url: string) {
    const why = await unsafeTarget(url, this.allowPrivate);
    if (why) throw new HttpError(400, 'VALIDATION', why);
  }

  async create(gameId: string, accountId: string | null, raw: WebhookInput): Promise<{ webhook: Webhook; secret: string }> {
    const input = webhookInputSchema.parse(raw);
    await this.check(input.url);
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const [row] = await this.app.db
      .insert(webhooks)
      .values({ gameId, url: input.url, events: [...new Set(input.events)], active: input.active, secret, createdBy: accountId })
      .returning();
    this.cache.delete(gameId);
    return { webhook: toWebhook(row!), secret };
  }

  async update(gameId: string, id: string, raw: unknown): Promise<Webhook> {
    const patch = webhookPatchSchema.parse(raw);
    if (patch.url) await this.check(patch.url);
    const [row] = await this.app.db
      .update(webhooks)
      .set({ ...patch, ...(patch.events ? { events: [...new Set(patch.events)] } : {}), ...(patch.active ? { failures: 0 } : {}) })
      .where(and(eq(webhooks.id, id), eq(webhooks.gameId, gameId)))
      .returning();
    if (!row) throw notFound('Webhook introuvable.');
    this.cache.delete(gameId);
    return toWebhook(row);
  }

  async remove(gameId: string, id: string): Promise<void> {
    const done = await this.app.db.delete(webhooks).where(and(eq(webhooks.id, id), eq(webhooks.gameId, gameId))).returning({ id: webhooks.id });
    if (done.length === 0) throw notFound('Webhook introuvable.');
    this.cache.delete(gameId);
  }

  /** Envoi d'essai, attendu : renvoie le statut HTTP obtenu. */
  async ping(gameId: string, id: string): Promise<{ status: number | null; error: string | null }> {
    const [row] = await this.app.db.select().from(webhooks).where(and(eq(webhooks.id, id), eq(webhooks.gameId, gameId)));
    if (!row) throw notFound('Webhook introuvable.');
    const payload: WebhookPayload = { id: randomUUID(), event: 'ping', gameId, occurredAt: new Date().toISOString(), data: {} };
    return this.send(row, payload);
  }

  private async hooksOf(gameId: string): Promise<Row[]> {
    const hit = this.cache.get(gameId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.rows;
    const rows = await this.app.db.select().from(webhooks).where(and(eq(webhooks.gameId, gameId), eq(webhooks.active, true)));
    this.cache.set(gameId, { at: Date.now(), rows });
    return rows;
  }

  /** Abonné du bus : chaque webhook intéressé reçoit l'événement. */
  readonly onEvent = async (e: BusEvent): Promise<void> => {
    if (this.closed) return;
    const targets = (await this.hooksOf(e.gameId)).filter((h) => h.events.includes(e.type));
    const payload: WebhookPayload = { id: randomUUID(), event: e.type, gameId: e.gameId, occurredAt: e.occurredAt, data: e.data };
    for (const hook of targets) void this.deliver(hook, payload, 0);
  };

  private async deliver(hook: Row, payload: WebhookPayload, attempt: number): Promise<void> {
    if (this.closed) return;
    const { status, error } = await this.send(hook, payload);
    const ok = status !== null && status >= 200 && status < 300;
    const retryable = !ok && (status === null || status >= 500 || status === 429);
    if (!ok && retryable && attempt < RETRY_DELAYS_MS.length) {
      const t = setTimeout(() => {
        this.timers.delete(t);
        void this.deliver(hook, payload, attempt + 1);
      }, RETRY_DELAYS_MS[attempt]);
      this.timers.add(t);
    }
  }

  private async send(hook: Row, payload: WebhookPayload): Promise<{ status: number | null; error: string | null }> {
    const body = JSON.stringify(payload);
    const timestamp = String(Math.floor(Date.now() / 1000));
    let status: number | null = null;
    let error: string | null = null;
    try {
      // Revérifié à chaque envoi : un nom de domaine peut changer d'adresse (DNS rebinding).
      const why = await unsafeTarget(hook.url, this.allowPrivate);
      if (why) throw new Error(why);
      const res = await fetch(hook.url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'content-type': 'application/json',
          'user-agent': 'BSE-MapLink-Webhooks/1',
          'x-bse-event': payload.event,
          'x-bse-delivery': payload.id,
          'x-bse-timestamp': timestamp,
          'x-bse-signature': sign(hook.secret, timestamp, body),
        },
        body,
      });
      status = res.status;
      if (status < 200 || status >= 300) error = `HTTP ${status}`;
      await res.body?.cancel().catch(() => {});
    } catch (err) {
      error = err instanceof Error ? err.message.slice(0, 200) : 'Échec';
    }
    const ok = error === null;
    await this.app.db
      .update(webhooks)
      .set({
        lastStatus: status,
        lastError: error,
        lastDeliveryAt: new Date(),
        failures: ok ? 0 : sql`${webhooks.failures} + 1`,
        active: ok ? undefined : sql`${webhooks.failures} + 1 < ${MAX_FAILURES}`,
      })
      .where(eq(webhooks.id, hook.id))
      .catch(() => {});
    if (!ok) this.cache.delete(hook.gameId);
    return { status, error };
  }
}
