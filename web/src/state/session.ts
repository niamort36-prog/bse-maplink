import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Account } from '@bse/shared';

interface SessionState {
  token: string | null;
  account: Account | null;
  signIn: (token: string, account: Account) => void;
  signOut: () => void;
}

/** Session orga, persistante : fermer l'onglet ne déconnecte pas. */
export const useSession = create<SessionState>()(
  persist(
    (set) => ({
      token: null,
      account: null,
      signIn: (token, account) => set({ token, account }),
      signOut: () => set({ token: null, account: null }),
    }),
    { name: 'bse.session' },
  ),
);
