import { z } from 'zod';

/*
 * Modes de jeu (D71) : registre de règles qui s'ajoutent à une partie. L'orga
 * les active un par un. Le premier : la capture de drapeaux.
 *
 * Un drapeau est posé par l'orga, neutre (gris) ou déjà à une équipe. On le
 * capture en scannant SON QR code sur le terrain ; le serveur vérifie le code,
 * les verrous et les conditions (drapeaux à tenir avant), puis le donne à
 * l'équipe du joueur. Les QR appartiennent au compte de l'orga : imprimés une
 * fois, ils resservent d'une partie à l'autre.
 */

export const GAME_MODES = ['flags'] as const;
export type GameMode = (typeof GAME_MODES)[number];
export const gameModeSchema = z.enum(GAME_MODES);

const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

/** Conditions de capture : drapeaux que l'équipe doit tenir avant (tous ou l'un d'eux). */
export const flagPrerequisitesSchema = z.object({
  flagIds: z.array(z.uuid()).max(20).default([]),
  mode: z.enum(['all', 'any']).default('all'),
});
export type FlagPrerequisites = z.infer<typeof flagPrerequisitesSchema>;

export const flagInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  position: lonLat,
  /** Équipe qui le tient au départ ; null = neutre. */
  ownerTeamId: z.uuid().nullable().default(null),
  /** Capture bloquée par l'orga. */
  orgaLocked: z.boolean().default(false),
  prerequisites: flagPrerequisitesSchema.default({ flagIds: [], mode: 'all' }),
  /** QR réutilisable (compte de l'orga) qui sert à le capturer. */
  tagId: z.uuid().nullable().default(null),
});
export type FlagInput = z.input<typeof flagInputSchema>;
export const flagPatchSchema = z
  .object({
    name: flagInputSchema.shape.name,
    position: lonLat,
    ownerTeamId: z.uuid().nullable(),
    orgaLocked: z.boolean(),
    prerequisites: flagPrerequisitesSchema,
    tagId: z.uuid().nullable(),
  })
  .partial();
export type FlagPatch = z.infer<typeof flagPatchSchema>;

export const flagSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  name: z.string(),
  position: lonLat,
  ownerTeamId: z.uuid().nullable(),
  orgaLocked: z.boolean(),
  prerequisites: flagPrerequisitesSchema,
  /** Orga seulement : le QR associé. Les joueurs savent juste s'il y en a un. */
  tagId: z.uuid().nullable(),
  hasQr: z.boolean(),
  /** Dernière prise : qui, quand (serveur). */
  capturedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type Flag = z.infer<typeof flagSchema>;

export const captureFlagSchema = z.object({ code: z.string().trim().min(4).max(300) });

/* ---------- QR réutilisables ---------- */

export const flagTagSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  code: z.string(),
  createdAt: z.string(),
});
export type FlagTag = z.infer<typeof flagTagSchema>;
export const flagTagInputSchema = z.object({ name: z.string().trim().min(1).max(40) });

/** Chemin du lien encodé dans le QR d'un drapeau. */
export const FLAG_QR_PATH = '/f/';
/** Alphabet des codes : pas de 0/O ni 1/I/L, lisibles à recopier. */
export const FLAG_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const FLAG_CODE_LENGTH = 10;

/** Code d'un drapeau lu dans un QR (lien `…/f/CODE`) ou tapé à la main. Pur. */
export function flagCodeFromText(text: string): string | null {
  const s = text.trim();
  const m = /\/f\/([A-Za-z0-9]{4,40})\/?(?:[?#].*)?$/.exec(s);
  const raw = m ? m[1]! : /^[A-Za-z0-9-]{4,40}$/.test(s) ? s.replace(/-/g, '') : null;
  return raw ? raw.toUpperCase() : null;
}

/* ---------- Règles pures ---------- */

export type CaptureRefusal = 'FLAG_OWN' | 'FLAG_LOCKED' | 'FLAG_PREREQUISITES';

/** Les conditions de capture sont-elles remplies pour cette équipe ? */
export function prerequisitesMet(flag: { prerequisites: FlagPrerequisites }, teamId: string, ownerOf: (flagId: string) => string | null | undefined): boolean {
  const ids = flag.prerequisites.flagIds.filter((id) => ownerOf(id) !== undefined);
  if (ids.length === 0) return true;
  const held = ids.filter((id) => ownerOf(id) === teamId).length;
  return flag.prerequisites.mode === 'any' ? held > 0 : held === ids.length;
}

/**
 * Une équipe peut-elle prendre ce drapeau ? `perkLocked` : un verrou adverse
 * (perk) est actif sur lui. Ne vérifie ni le QR ni l'état de la partie.
 */
export function captureRefusal(
  flag: { ownerTeamId: string | null; orgaLocked: boolean; prerequisites: FlagPrerequisites },
  teamId: string,
  ownerOf: (flagId: string) => string | null | undefined,
  perkLocked: boolean,
): CaptureRefusal | null {
  if (flag.ownerTeamId === teamId) return 'FLAG_OWN';
  if (flag.orgaLocked || perkLocked) return 'FLAG_LOCKED';
  if (!prerequisitesMet(flag, teamId, ownerOf)) return 'FLAG_PREREQUISITES';
  return null;
}

/** Les conditions forment-elles une boucle (A demande B qui demande A) ? Pur. */
export function prerequisitesCycle(flagId: string, prerequisites: readonly string[], all: ReadonlyMap<string, readonly string[]>): boolean {
  const seen = new Set<string>();
  const stack = [...prerequisites];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === flagId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(all.get(id) ?? []));
  }
  return false;
}

/** Version d'un drapeau pour le replay ; `flag: null` = supprimé à cet instant. */
export const replayFlagVersionSchema = z.object({ flagId: z.uuid(), at: z.string(), flag: flagSchema.nullable() });
export type ReplayFlagVersion = z.infer<typeof replayFlagVersionSchema>;

/** Drapeaux tels qu'ils étaient à l'instant t. Pur. */
export function flagsAt(versions: readonly ReplayFlagVersion[], t: number): Flag[] {
  const last = new Map<string, ReplayFlagVersion>();
  for (const v of versions) {
    if (Date.parse(v.at) > t) continue;
    const prev = last.get(v.flagId);
    if (!prev || Date.parse(prev.at) <= Date.parse(v.at)) last.set(v.flagId, v);
  }
  return [...last.values()].flatMap((v) => (v.flag ? [v.flag] : []));
}
