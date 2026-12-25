import { execFile } from 'node:child_process';
import { z } from 'zod';
import type { BrainView, Delay, Side } from './protocol';

/*
 * Ollama, partagé par les deux camps : un seul appel à la fois. Rien n'est gardé d'un appel à l'autre, chacun porte
 * tout son contexte et ne vient que d'un camp.
 */

const NUM_CTX = 16_384;
const KEEP_ALIVE = '60m';
/** Large : le premier appel charge le modèle dans la carte graphique. */
const TIMEOUT_MS = 180_000;
const POLL_MS = 15_000;
/** Réponses gardées par camp pour en dire le délai. */
const MEASURED = 20;

export interface Turn {
  role: 'system' | 'user';
  content: string;
}
/** Au-delà, un travail de fond passe à son tour. */
const MAX_PASSED = 12;

interface Job {
  side: Side;
  priority: number;
  /** Appels passés devant lui. */
  passed: number;
  signal: AbortSignal;
  run: () => Promise<void>;
  cancel: () => void;
}

export class BrainError extends Error {}

/** Modèle conseillé selon la mémoire de la carte graphique (noms vérifiés dans la bibliothèque Ollama). */
export function suggestModel(gpuGb: number | null): string {
  if (gpuGb === null) return 'qwen3.5:4b';
  if (gpuGb >= 22) return 'gemma4:26b-a4b-it-qat';
  if (gpuGb >= 15) return 'gpt-oss:20b';
  return gpuGb >= 11 ? 'gemma4:12b' : 'qwen3.5:4b';
}

const gpuMemory = () =>
  new Promise<number | null>((resolve) =>
    execFile('nvidia-smi', ['--query-gpu=memory.total', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 5000 }, (err, out) => {
      const mb = err ? NaN : Math.max(...out.trim().split('\n').map(Number));
      resolve(Number.isFinite(mb) ? Math.round(mb / 1024) : null);
    }),
  );

const chatSchema = z.object({ message: z.object({ content: z.string() }), done_reason: z.string().optional() });
const tagsSchema = z.object({ models: z.array(z.object({ name: z.string(), remote_host: z.string().optional() })) });

export class Brain {
  private readonly base: string;
  private readonly queue: Job[] = [];
  private running = false;
  private lastSide: Side | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly thinking = new Map<string, boolean>();
  private up = false;
  private models: string[] = [];
  private gpuGb: number | null = null;
  private lastMs: number | null = null;
  private error: string | null = null;
  private readonly delays: Record<Side, Array<{ waitMs: number; totalMs: number }>> = { A: [], B: [] };

  constructor(
    url: string,
    private readonly chosen: () => string | undefined,
    private readonly onChange: () => void,
  ) {
    const { hostname, origin } = new URL(url);
    // Les données d'une partie ne quittent pas ce PC.
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) throw new Error('OLLAMA_URL doit désigner ce PC (127.0.0.1).');
    this.base = origin;
  }

  async start(): Promise<void> {
    this.timer = setInterval(() => void this.poll(), POLL_MS);
    this.gpuGb = await gpuMemory();
    await this.poll();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    for (const job of this.queue.splice(0)) job.cancel();
  }

  /** Modèle utilisé : celui choisi, sinon le conseillé s'il est installé, sinon le premier installé. */
  get model(): string | null {
    const chosen = this.chosen();
    if (chosen && this.models.includes(chosen)) return chosen;
    const suggested = suggestModel(this.gpuGb);
    return this.models.includes(suggested) ? suggested : (this.models[0] ?? null);
  }

  view(): BrainView {
    return { up: this.up, model: this.model, models: this.models, suggested: suggestModel(this.gpuGb), gpuGb: this.gpuGb, lastMs: this.lastMs, delays: { A: summed(this.delays.A), B: summed(this.delays.B) }, busy: this.running, error: this.error };
  }

  async poll(): Promise<void> {
    const before = JSON.stringify(this.view());
    try {
      const { models } = tagsSchema.parse(await this.request('/api/tags', undefined, AbortSignal.timeout(5000)));
      // Un modèle « cloud » enverrait la partie hors de ce PC.
      this.models = models.filter((m) => !m.remote_host && !/[:-]cloud$/.test(m.name)).map((m) => m.name);
      this.up = true;
    } catch {
      this.up = false;
    }
    if (JSON.stringify(this.view()) !== before) this.onChange();
  }

  /** Charge le modèle à l'avance, pour que la première réponse ne se fasse pas attendre. */
  warm(): void {
    if (this.up && this.model && !this.running) void this.request('/api/chat', { model: this.model, messages: [], keep_alive: KEEP_ALIVE, options: { num_ctx: NUM_CTX } }, AbortSignal.timeout(TIMEOUT_MS)).catch(() => {});
  }

  /**
   * Une question, une réponse conforme au schéma. Les plus urgentes d'abord ; à égalité, chaque camp à son tour. Un camp n'a
   * jamais qu'un appel de jeu en file : l'autre attend donc un appel au plus. Priorité négative : travail de fond, non mesuré.
   */
  ask<T>(side: Side, priority: number, turns: Turn[], schema: z.ZodType<T>, signal: AbortSignal, { temperature = 0.6, measured = true } = {}): Promise<T> {
    const asked = Date.now();
    return new Promise<T>((resolve, reject) => {
      const cancel = () => reject(new BrainError('Appel annulé.'));
      this.queue.push({
        side,
        priority,
        passed: 0,
        signal,
        cancel,
        run: () => {
          const waitMs = Date.now() - asked;
          return this.generate(turns, schema, signal, temperature).then((value) => {
            if (priority >= 0 && measured) this.delays[side] = [...this.delays[side], { waitMs, totalMs: Date.now() - asked }].slice(-MEASURED);
            resolve(value);
          }, (err: unknown) => reject(signal.aborted ? new BrainError('Appel annulé.') : err instanceof Error ? err : new Error(String(err))));
        },
      });
      void this.pump();
    });
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.onChange();
    while (this.queue.length) {
      const top = Math.max(...this.queue.map((j) => j.priority));
      const best = this.queue.filter((j) => j.priority === top);
      // Deux camps bavards ne laissent jamais de trou : sans ce tour garanti, la mémoire ne serait jamais résumée.
      const job = this.queue.find((j) => j.passed >= MAX_PASSED) ?? best.find((j) => j.side !== this.lastSide) ?? best[0]!;
      this.queue.splice(this.queue.indexOf(job), 1);
      for (const j of this.queue) j.passed++;
      if (job.signal.aborted) {
        job.cancel();
        continue;
      }
      this.lastSide = job.side;
      await job.run();
    }
    this.running = false;
    this.onChange();
  }

  private async generate<T>(turns: Turn[], schema: z.ZodType<T>, signal: AbortSignal, temperature: number): Promise<T> {
    if (!this.model) await this.poll();
    const { model } = this;
    if (!model) throw this.failed(this.up ? 'Aucun modèle installé dans Ollama.' : 'Ollama ne répond pas : lancez-le.');
    const started = Date.now();
    for (let attempt = 1; ; attempt++) {
      let raw: unknown;
      try {
        raw = await this.request(
          '/api/chat',
          { model, messages: turns, format: z.toJSONSchema(schema), stream: false, think: await this.think(model), keep_alive: KEEP_ALIVE, options: { num_ctx: NUM_CTX, num_predict: 1200, temperature } },
          AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
        );
      } catch (err) {
        if (signal.aborted) throw err;
        throw this.failed(err instanceof BrainError ? err.message : (err as Error).name === 'TimeoutError' ? 'Ollama a mis trop de temps à répondre.' : 'Ollama ne répond pas : lancez-le.');
      }
      const parsed = parseReply(raw, schema);
      if (parsed) {
        this.lastMs = Date.now() - started;
        this.error = null;
        return parsed.value;
      }
      if (attempt === 2) throw this.failed('Réponse du modèle illisible, deux fois de suite.');
    }
  }

  private failed(message: string): BrainError {
    this.error = message;
    return new BrainError(message);
  }

  /** Réflexion coupée si le modèle le permet : elle multiplie le délai. gpt-oss ne sait que la réduire. */
  private async think(model: string): Promise<false | 'low' | undefined> {
    if (!this.thinking.has(model)) {
      const show = (await this.request('/api/show', { model }, AbortSignal.timeout(5000)).catch(() => ({}))) as { capabilities?: string[] };
      this.thinking.set(model, show.capabilities?.includes('thinking') ?? false);
    }
    return this.thinking.get(model) ? (model.startsWith('gpt-oss') ? 'low' : false) : undefined;
  }

  private async request(path: string, body: unknown, signal: AbortSignal): Promise<unknown> {
    const res = await fetch(this.base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal });
    if (!res.ok) throw new BrainError(`Ollama refuse l'appel (${res.status}) : ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }
}

function summed(list: ReadonlyArray<{ waitMs: number; totalMs: number }>): Delay | null {
  if (!list.length) return null;
  const mean = (of: (x: (typeof list)[number]) => number) => Math.round(list.reduce((s, x) => s + of(x), 0) / list.length);
  return { count: list.length, meanMs: mean((x) => x.totalMs), worstMs: Math.max(...list.map((x) => x.totalMs)), waitMs: mean((x) => x.waitMs) };
}

function parseReply<T>(raw: unknown, schema: z.ZodType<T>): { value: T } | null {
  try {
    return { value: schema.parse(JSON.parse(chatSchema.parse(raw).message.content)) };
  } catch {
    return null;
  }
}
