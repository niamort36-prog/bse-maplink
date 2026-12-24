import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { PlayerProfile } from '@bse/shared';
import { purgeCache } from '../offline/localCache';

interface Slot {
  token: string;
  profile: PlayerProfile;
}

interface PlayerSessionState {
  token: string | null;
  /** Profil gardé en cache : l'app rouverte hors réseau sait où elle en est (§4.1). */
  profile: PlayerProfile | null;
  /** L'autre session, en attente (D125) : la partie pendant un sandbox, ou le sandbox pendant une partie. */
  other: Slot | null;
  join: (token: string, profile: PlayerProfile) => void;
  setProfile: (profile: PlayerProfile) => void;
  /** Passe sur le sandbox, ou sur la partie (rien si l'on n'en a pas) ; l'autre reste en attente. */
  show: (sandbox: boolean) => void;
  /** Pourquoi la session a pris fin, pour l'expliquer au joueur (retiré par l'orga…). */
  endedReason: 'revoked' | null;
  leave: (reason?: 'revoked') => void;
  /** Oublie la session en attente, révoquée par le serveur (D126). */
  dropOther: () => void;
}

/** Caches d'une session : photo, marqueurs, zones, trace… effacés avec elle. */
const CACHES = ['bse.live.', 'bse.objects.', 'bse.zones.', 'bse.flags.', 'bse.escort.', 'bse.rush.', 'bse.br.', 'bse.overlays.', 'bse.command.', 'bse.mortar.', 'bse.medic.', 'bse.mesh.', 'bse.chat.', 'bse.route.', 'bse.missions.', 'bse.blocks.', 'bse.backlog'];

const current = (s: PlayerSessionState): Slot | null => (s.token && s.profile ? { token: s.token, profile: s.profile } : null);
const isSandbox = (s: Slot | null) => !!s?.profile.game.sandbox;

export const usePlayerSession = create<PlayerSessionState>()(
  persist(
    (set, get) => ({
      token: null,
      profile: null,
      other: null,
      endedReason: null,
      join: (token, profile) =>
        set((s) => {
          const cur = current(s);
          // Une partie et un sandbox cohabitent ; deux parties (ou deux sandbox), non.
          const keep = cur && isSandbox(cur) !== !!profile.game.sandbox ? cur : isSandbox(s.other) !== !!profile.game.sandbox ? s.other : null;
          return { token, profile, other: keep, endedReason: null };
        }),
      setProfile: (profile) => set({ profile }),
      show: (sandbox) =>
        set((s) => {
          const cur = current(s);
          // Vers le sandbox : il en faut un. Vers la partie : seulement depuis le sandbox (sans partie, la carte libre).
          if (sandbox ? !isSandbox(s.other) : !isSandbox(cur)) return s;
          return { token: s.other?.token ?? null, profile: s.other?.profile ?? null, other: cur, endedReason: null };
        }),
      dropOther: () => {
        const { other } = get();
        if (!other) return;
        purgeCache(CACHES, [other.profile.game.id, other.profile.membershipId, ...(isSandbox(other) ? [] : ['bse.backlog'])]);
        set({ other: null });
      },
      leave: (reason) => {
        const s = get();
        const cur = current(s);
        const back = isSandbox(cur) ? s.other : null;
        // Un sandbox ouvert depuis la partie que l'on quitte finit avec elle (D126).
        if (cur && s.other?.profile.game.parentId === cur.profile.game.id) get().dropOther();
        if (get().other && cur) {
          // L'autre session garde ses caches : on n'efface que ce qui porte l'identifiant de celle-ci.
          purgeCache(CACHES, [cur.profile.game.id, cur.profile.membershipId, ...(isSandbox(cur) ? [] : ['bse.backlog'])]);
        } else purgeCache(CACHES);
        // Images superposées gardées pour le hors-ligne (D100, overlays/images.ts) ; un sandbox n'en a pas.
        if (!isSandbox(cur) && typeof caches !== 'undefined') void caches.delete('bse-overlays').catch(() => undefined);
        set({ token: back?.token ?? null, profile: back?.profile ?? null, other: back ? null : get().other, endedReason: isSandbox(cur) ? null : (reason ?? null) });
      },
    }),
    { name: 'bse.player' },
  ),
);
