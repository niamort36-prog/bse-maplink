import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { pushBacklog, type BacklogPoint, type SendPolicy } from '@bse/shared';

interface BacklogState {
  /** À qui appartient la trace : une autre session ne l'envoie pas. */
  membershipId: string | null;
  points: BacklogPoint[];
  push: (membershipId: string, point: BacklogPoint, policy: SendPolicy) => void;
  clear: () => void;
}

/** Trace GPS gardée pendant une coupure (§7), conservée même si la page est rechargée. */
export const useBacklog = create<BacklogState>()(
  persist(
    (set) => ({
      membershipId: null,
      points: [],
      push: (membershipId, point, policy) =>
        set((s) => ({ membershipId, points: pushBacklog(s.membershipId === membershipId ? s.points : [], point, policy) })),
      clear: () => set({ points: [] }),
    }),
    { name: 'bse.backlog', partialize: ({ membershipId, points }) => ({ membershipId, points }) },
  ),
);
