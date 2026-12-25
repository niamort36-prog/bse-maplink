import { z } from 'zod';
import { ApiError, apiUrlSchema } from './api';
import { Commander } from './commander';
import { SIDES, type AppView, type Side } from './protocol';
import type { Store } from './store';

export const joinSchema = z.object({
  api: apiUrlSchema,
  link: z.string().trim().min(1).max(500),
  callsign: z.string().trim().min(2, 'L\'indicatif doit faire au moins 2 caractères.').max(20),
});

/** Les deux commandants. Un seul suffit : l'autre reste simplement hors partie. */
export class Camps {
  readonly all: Record<Side, Commander>;
  private joining = false;

  constructor(
    private readonly store: Store,
    private readonly defaultApi: string,
    onChange: () => void,
  ) {
    this.all = { A: new Commander('A', store, onChange), B: new Commander('B', store, onChange) };
  }

  resume(): void {
    for (const side of SIDES) this.all[side].resume();
  }

  async join(side: Side, input: z.infer<typeof joinSchema>): Promise<void> {
    // Une adhésion à la fois : un double clic créerait deux joueurs, et les deux camps se comparent l'un à l'autre.
    if (this.joining) throw new ApiError(409, 'BUSY', 'Une adhésion est déjà en cours.');
    this.joining = true;
    try {
      await this.all[side].join(input.api, input.link, input.callsign, this.all[side === 'A' ? 'B' : 'A'].state?.profile ?? null);
    } finally {
      this.joining = false;
    }
  }

  view(): AppView {
    return { api: this.store.data.api ?? this.defaultApi, camps: SIDES.map((s) => this.all[s].view()) };
  }

  stop(): void {
    for (const side of SIDES) this.all[side].stop();
  }
}
