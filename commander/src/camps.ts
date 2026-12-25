import { z } from 'zod';
import { ApiError, apiUrlSchema } from './api';
import { BrainError, type Brain } from './brain';
import type { DiscordMessage, DiscordPort } from './discord';
import { Officer, type Pace } from './officer';
import { personaSchema, type Settings } from './profile';
import { SIDES, type AppView, type Side } from './protocol';
import { emergencyWords, type Store } from './store';
import { Ground } from './terrain/ground';
import type { Terrain } from './terrain/terrain';
import type { Weather } from './weather';

export const joinSchema = z.object({
  api: apiUrlSchema,
  link: z.string().trim().min(1).max(500),
  callsign: z.string().trim().min(2, 'L\'indicatif doit faire au moins 2 caractères.').max(20),
});
export const brainSettingsSchema = z
  .object({ model: z.string().max(200), emergencyWords: z.array(z.string().trim().min(2).max(60)).min(1, 'Gardez au moins un mot d\'urgence.').max(300) })
  .partial();
const personaName = z.string().trim().min(1, 'Donnez un nom au profil.').max(60).refine((n) => n !== '__proto__', 'Nom refusé.');
export const buildingsSchema = z.object({ ids: z.array(z.string().max(60)).min(1).max(2000), open: z.boolean() });
export const savePersonaSchema = z.object({ name: personaName, persona: personaSchema.nullable() });

const portraitSchema = z.object({ known: z.boolean(), sheet: z.string() });

/** Les deux commandants. Un seul suffit : l'autre reste simplement hors partie. */
export class Camps {
  readonly all: Record<Side, Officer>;
  private joining = false;

  constructor(
    private readonly store: Store,
    private readonly brain: Brain,
    private readonly defaultApi: string,
    private readonly onChange: () => void,
    pace?: Pace,
    readonly terrain: Terrain | null = null,
    maxSlope = 25,
    private readonly discord: DiscordPort | null = null,
    private readonly weather: Weather | null = null,
  ) {
    const changed = () => {
      const limits = SIDES.map((s) => this.all[s].commander.limits);
      // Où sont les joueurs : sur une grande emprise, c'est là que le terrain compte.
      const at = SIDES.flatMap((s) => this.all[s].commander.state?.live?.members.flatMap((m) => (m.position && m.status !== 'out' ? [[m.position.lon, m.position.lat] as [number, number]] : [])) ?? []);
      terrain?.need(limits, at.length ? [at.reduce((a, p) => a + p[0], 0) / at.length, at.reduce((a, p) => a + p[1], 0) / at.length] : null);
      weather?.need(limits);
      this.link();
      onChange();
    };
    const officer = (side: Side) => new Officer(side, store, brain, changed, pace, terrain && new Ground(terrain, maxSlope), () => SIDES.some((s) => this.all[s].alerted), discord, weather);
    this.all = { A: officer('A'), B: officer('B') };
  }

  resume(): void {
    for (const side of SIDES) {
      this.all[side].validate();
      this.all[side].commander.resume();
    }
  }

  /** Dit au bot Discord quels salons écouter. */
  private link(): void {
    this.discord?.want(SIDES.flatMap((s) => {
      const { channelId, settings } = this.all[s];
      return channelId ? [{ channelId, readAll: settings.discord.listen === 'all' }] : [];
    }));
  }

  /** Un message Discord ne va qu'au commandant de son salon. */
  hear(m: DiscordMessage): void {
    for (const side of SIDES) if (this.all[side].channelId === m.channelId) this.all[side].hear(m);
  }

  set(side: Side, patch: Partial<Settings>): void {
    const other = this.all[side === 'A' ? 'B' : 'A'];
    if (patch.discord?.channelId && patch.discord.channelId === other.channelId) throw new ApiError(409, 'SAME_CHANNEL', 'L\'autre commandant utilise déjà ce salon : chaque équipe doit avoir le sien.');
    this.all[side].configure(patch);
  }

  async join(side: Side, input: z.infer<typeof joinSchema>): Promise<void> {
    // Une adhésion à la fois : un double clic créerait deux joueurs, et les deux camps se comparent l'un à l'autre.
    if (this.joining) throw new ApiError(409, 'BUSY', 'Une adhésion est déjà en cours.');
    this.joining = true;
    try {
      await this.all[side].commander.join(input.api, input.link, input.callsign, this.all[side === 'A' ? 'B' : 'A'].commander.state?.profile ?? null);
    } finally {
      this.joining = false;
    }
  }

  /** « Couper les IA » : les deux passent en Muet tout de suite. */
  mute(): void {
    for (const side of SIDES) this.all[side].configure({ mode: 'mute' });
  }

  configure(patch: z.infer<typeof brainSettingsSchema>): void {
    this.store.update((d) => Object.assign(d, patch));
    if (patch.model) this.brain.warm();
    this.onChange();
  }

  savePersona({ name, persona }: z.infer<typeof savePersonaSchema>): void {
    this.store.update((d) => {
      const { [name]: _, ...rest } = d.personas ?? {};
      d.personas = persona ? { ...rest, [name]: persona } : rest;
    });
    this.onChange();
  }

  /** Fiche d'une personne réelle, à relire par l'orga : un petit modèle se trompe sur les gens peu connus. */
  async portrait(side: Side, name: string): Promise<string> {
    const system = `Vous préparez une fiche pour un commandant de partie d'airsoft, inspirée d'une personne réelle. En français, texte simple sans mise en forme, 120 mots environ, quatre rubriques : façon de commander, tempérament, tactiques, manière de parler.
Interdits : citation, propos prêtés à la personne, idéologie de haine, apologie de crimes, vie privée. Ne gardez que la façon de commander.
"known" vaut false si vous ne connaissez pas cette personne avec certitude ; "sheet" est alors vide.`;
    try {
      const { known, sheet } = await this.brain.ask(side, -1, [{ role: 'system', content: system }, { role: 'user', content: `Personne : ${JSON.stringify(name)}` }], portraitSchema, AbortSignal.timeout(180_000));
      if (!known || !sheet.trim()) throw new ApiError(404, 'UNKNOWN', 'Le modèle ne connaît pas assez cette personne : écrivez la fiche vous-même.');
      return sheet.trim().slice(0, 3000);
    } catch (err) {
      throw err instanceof BrainError ? new ApiError(502, 'BRAIN', err.message) : err;
    }
  }

  view(): AppView {
    const d = this.store.data;
    return { api: d.api ?? this.defaultApi, terrain: this.terrain?.view() ?? null, discord: this.discord?.view() ?? null, weather: this.weather?.view() ?? null, brain: this.brain.view(), personas: d.personas ?? {}, emergencyWords: [...emergencyWords(d)], camps: SIDES.map((s) => this.all[s].view()) };
  }

  stop(): void {
    for (const side of SIDES) this.all[side].stop();
    this.brain.stop();
    this.discord?.stop();
    this.terrain?.stop();
    this.weather?.stop();
  }
}
