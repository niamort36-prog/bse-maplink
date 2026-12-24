import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { canTrimReplay, type PlayerProfile } from '@bse/shared';
import { purgeCache } from '../offline/localCache';

export interface Slot {
  token: string;
  profile: PlayerProfile;
}

/** Partie finie ou quittée (D128) : le nom et mes informations de joueur restent, même une fois la partie effacée. */
export interface PastGame {
  /** Ouvre encore son replay ; null une fois la partie effacée du serveur, ou lue depuis un fichier. */
  token: string | null;
  profile: PlayerProfile;
  endedAt: string | null;
  /** Effacement prévu par l'orga. */
  purgeAt: string | null;
  /** Replay gardé sur l'appareil (replay/saved.ts). */
  saved?: boolean;
}

interface PlayerSessionState {
  token: string | null;
  /** Profil gardé en cache : l'app rouverte hors réseau sait où elle en est (§4.1). */
  profile: PlayerProfile | null;
  /** Les autres sessions ouvertes, la plus récemment utilisée d'abord : au plus deux parties et deux sandbox en tout (D128). */
  others: Slot[];
  past: PastGame[];
  /** Rejoint une partie ou un sandbox ; renvoie les sessions fermées faute de place, à quitter côté serveur. */
  join: (token: string, profile: PlayerProfile) => Slot[];
  setProfile: (profile: PlayerProfile) => void;
  /** Passe sur cette partie ou ce sandbox ; null : aucun (carte libre). Les autres restent en attente. */
  open: (gameId: string | null) => void;
  /** Pourquoi la session a pris fin, pour l'expliquer au joueur (retiré par l'orga…). */
  endedReason: 'revoked' | null;
  /** Quitte la session active. */
  leave: (reason?: 'revoked') => void;
  /** Ferme une session, active ou non : quittée, terminée, ou révoquée par le serveur. */
  close: (gameId: string, info?: Partial<PastGame>) => void;
  setPast: (gameId: string, info: Partial<PastGame>) => void;
  addPast: (list: PastGame[]) => void;
  removePast: (gameId: string) => void;
}

/** Parties, et sandbox, ouverts en même temps sur l'appareil (D128). */
export const MAX_OPEN = 2;

/** Caches d'une session : photo, marqueurs, zones, trace… effacés avec elle. */
const CACHES = ['bse.live.', 'bse.objects.', 'bse.zones.', 'bse.flags.', 'bse.escort.', 'bse.rush.', 'bse.br.', 'bse.overlays.', 'bse.command.', 'bse.mortar.', 'bse.medic.', 'bse.mesh.', 'bse.chat.', 'bse.route.', 'bse.missions.', 'bse.blocks.', 'bse.backlog'];

type Sessions = Pick<PlayerSessionState, 'token' | 'profile' | 'others'>;
const current = (s: Sessions): Slot | null => (s.token && s.profile ? { token: s.token, profile: s.profile } : null);
const isSandbox = (s: Slot) => !!s.profile.game.sandbox;
/** Toutes les sessions ouvertes, l'active d'abord. */
export const slotsOf = (s: Sessions): Slot[] => {
  const cur = current(s);
  return cur ? [cur, ...s.others] : s.others;
};
/** La partie qui attend derrière le sandbox actif ouvert depuis elle (D126). */
export const waitingSlot = (s: Sessions): Slot | null => (s.profile?.game.parentId ? (s.others.find((o) => o.profile.game.id === s.profile!.game.parentId) ?? null) : null);
/** Ce qu'il faudra fermer pour en ouvrir un de plus : le moins récemment utilisé, en dernier. `except` : déjà ouvert, il ne compte pas. */
export const overflow = (s: Sessions, sandbox: boolean, except?: string): Slot[] => slotsOf(s).filter((x) => isSandbox(x) === sandbox && x.profile.game.id !== except).slice(MAX_OPEN - 1);

/** Avant D128 : une seule autre session, `other`. */
export const migrate = (old: unknown): PlayerSessionState => {
  const { other, ...s } = (old ?? {}) as Partial<PlayerSessionState> & { other?: Slot | null };
  return { ...s, others: other ? [other] : [], past: [] } as unknown as PlayerSessionState;
};

export const usePlayerSession = create<PlayerSessionState>()(
  persist(
    (set, get) => ({
      token: null,
      profile: null,
      others: [],
      past: [],
      endedReason: null,
      join: (token, profile) => {
        const id = profile.game.id;
        const dropped = overflow(get(), !!profile.game.sandbox, id);
        for (const x of dropped) get().close(x.profile.game.id);
        set((s) => ({ token, profile, others: slotsOf(s).filter((x) => x.profile.game.id !== id), past: s.past.filter((g) => g.profile.game.id !== id), endedReason: null }));
        return dropped;
      },
      setProfile: (profile) => set({ profile }),
      open: (gameId) =>
        set((s) => {
          const list = slotsOf(s);
          const next = list.find((x) => x.profile.game.id === gameId);
          if (gameId ? !next : !current(s)) return s;
          return { token: next?.token ?? null, profile: next?.profile ?? null, others: list.filter((x) => x !== next), endedReason: null };
        }),
      leave: (reason) => {
        const s = get();
        const cur = current(s);
        if (!cur) return purgeCache(CACHES);
        const back = isSandbox(cur) ? (waitingSlot(s) ?? s.others.find((x) => !isSandbox(x))) : null;
        get().close(cur.profile.game.id, reason === 'revoked' ? { token: null } : {});
        if (back) get().open(back.profile.game.id);
        set({ endedReason: isSandbox(cur) ? null : (reason ?? null) });
      },
      close: (gameId, info) => {
        const slot = slotsOf(get()).find((x) => x.profile.game.id === gameId);
        if (!slot) return;
        forget(slot);
        // Session refusée (`token: null`) : retiré d'une partie en cours, rien à garder ; partie finie puis effacée, son nom et mes informations restent.
        const { status, expiresAt } = slot.profile.game;
        const over = canTrimReplay(status) || (expiresAt !== null && Date.parse(expiresAt) <= Date.now());
        if (!isSandbox(slot) && (over || info?.token !== null)) set((s) => ({ past: [{ ...slot, endedAt: null, purgeAt: null, ...info }, ...s.past.filter((g) => g.profile.game.id !== gameId)] }));
      },
      setPast: (gameId, info) => set((s) => ({ past: s.past.map((g) => (g.profile.game.id === gameId ? { ...g, ...info } : g)) })),
      addPast: (list) => set((s) => ({ past: [...s.past, ...list.filter((n) => ![...s.past, ...slotsOf(s)].some((g) => g.profile.game.id === n.profile.game.id))] })),
      removePast: (gameId) => set((s) => ({ past: s.past.filter((g) => g.profile.game.id !== gameId) })),
    }),
    {
      name: 'bse.player',
      version: 1,
      migrate,
    },
  ),
);

/** Retire une session et ses caches ; les sandbox ouverts depuis cette partie finissent avec elle (D126). */
function forget(slot: Slot) {
  const { getState: get, setState: set } = usePlayerSession;
  for (const box of slotsOf(get()).filter((x) => x.profile.game.parentId === slot.profile.game.id)) forget(box);
  const s = get();
  const active = s.token === slot.token;
  const left = slotsOf(s).filter((x) => x.token !== slot.token);
  const games = left.some((x) => !isSandbox(x));
  // Les autres sessions gardent leurs caches : on n'efface que ce qui porte l'identifiant de celle-ci.
  // La trace GPS est celle de la dernière partie utilisée (offline/backlog.ts).
  if (left.length) purgeCache(CACHES, [slot.profile.game.id, slot.profile.membershipId, ...(!isSandbox(slot) && (active || !games) ? ['bse.backlog'] : [])]);
  else purgeCache(CACHES);
  // Images superposées gardées pour le hors-ligne (D100, overlays/images.ts) ; un sandbox n'en a pas.
  if (!isSandbox(slot) && !games && typeof caches !== 'undefined') void caches.delete('bse-overlays').catch(() => undefined);
  set({ others: s.others.filter((x) => x.token !== slot.token), ...(active ? { token: null, profile: null } : {}) });
}
