import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { PlayerProfile } from '@bse/shared';

interface PlayerSessionState {
  token: string | null;
  /** Profil gardé en cache : l'app rouverte hors réseau sait où elle en est (§4.1). */
  profile: PlayerProfile | null;
  join: (token: string, profile: PlayerProfile) => void;
  setProfile: (profile: PlayerProfile) => void;
  leave: () => void;
}

export const usePlayerSession = create<PlayerSessionState>()(
  persist(
    (set) => ({
      token: null,
      profile: null,
      join: (token, profile) => set({ token, profile }),
      setProfile: (profile) => set({ profile }),
      leave: () => set({ token: null, profile: null }),
    }),
    { name: 'bse.player' },
  ),
);
