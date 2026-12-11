import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { PlayerProfile } from '@bse/shared';

interface PlayerSessionState {
  token: string | null;
  /** Profil gardé en cache : l'app rouverte hors réseau sait où elle en est (§4.1). */
  profile: PlayerProfile | null;
  join: (token: string, profile: PlayerProfile) => void;
  setProfile: (profile: PlayerProfile) => void;
  /** Pourquoi la session a pris fin, pour l'expliquer au joueur (retiré par l'orga…). */
  endedReason: 'revoked' | null;
  leave: (reason?: 'revoked') => void;
}

export const usePlayerSession = create<PlayerSessionState>()(
  persist(
    (set) => ({
      token: null,
      profile: null,
      endedReason: null,
      join: (token, profile) => set({ token, profile, endedReason: null }),
      setProfile: (profile) => set({ profile }),
      leave: (reason) => set({ token: null, profile: null, endedReason: reason ?? null }),
    }),
    { name: 'bse.player' },
  ),
);
