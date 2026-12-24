import type { TFunction } from 'i18next';
import { canTrimReplay, type PlayerGame, type PlayerProfile } from '@bse/shared';
import { api, ApiRequestError } from '../api/client';
import { overflow, slotsOf, usePlayerSession } from '../state/playerSession';

/** Deux parties et deux sandbox à la fois (D128) : au-delà, la plus ancienne est quittée ; on le demande avant. */
export function confirmOverflow(sandbox: boolean, t: TFunction): boolean {
  const names = overflow(usePlayerSession.getState(), sandbox).map((s) => s.profile.game.name);
  return names.length === 0 || confirm(t(sandbox ? 'games.overflowSandbox' : 'games.overflow', { name: names.join(', ') }));
}

/** Quitte côté serveur. Une partie finie ne se quitte plus : sa session ouvre encore le replay. */
export async function logout(profile: PlayerProfile, token: string | null): Promise<void> {
  if (token && !canTrimReplay(profile.game.status)) await api('/me/logout', { token, method: 'POST' }).catch(() => {});
}

/** Entre dans la partie ou le sandbox rejoint, et quitte ce qui dépasse. */
export function enter(res: { token: string; profile: PlayerProfile }): void {
  for (const s of usePlayerSession.getState().join(res.token, res.profile)) void logout(s.profile, s.token);
}

/** Demande au serveur où en sont mes parties : celles qui sont finies rejoignent la liste des parties terminées. */
export async function refreshGames(): Promise<void> {
  const state = usePlayerSession.getState();
  const ask = async (token: string): Promise<PlayerGame | 'gone' | null> => {
    try {
      return await api<PlayerGame>('/me/game', { token });
    } catch (err) {
      // Hors réseau, ou serveur pas encore à jour (404) : on garde ce qu'on sait.
      return err instanceof ApiRequestError && err.status === 401 ? 'gone' : null;
    }
  };
  const open = slotsOf(state).map(async ({ token, profile }) => {
    const g = await ask(token);
    const { close } = usePlayerSession.getState();
    if (g === 'gone') close(profile.game.id, { token: null });
    else if (g && canTrimReplay(g.status)) close(profile.game.id, { profile: withStatus(profile, g), endedAt: g.endedAt, purgeAt: g.purgeAt });
    else if (!g && canTrimReplay(profile.game.status)) close(profile.game.id);
  });
  const past = state.past.map(async ({ token, profile }) => {
    const g = token && (await ask(token));
    if (!g) return;
    usePlayerSession.getState().setPast(profile.game.id, g === 'gone' ? { token: null } : { profile: withStatus(profile, g), endedAt: g.endedAt, purgeAt: g.purgeAt });
  });
  await Promise.all([...open, ...past]);
}

const withStatus = (p: PlayerProfile, g: PlayerGame): PlayerProfile => ({ ...p, game: { ...p.game, name: g.name, status: g.status } });
