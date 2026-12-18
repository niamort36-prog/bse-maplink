import { z } from 'zod';

/*
 * Connecteur BSE Médical (D103). BSE Médical tire des cartes de blessure ; ses
 * parties multi vivent dans une base Firebase, par code (« TM32-… »), avec leurs
 * propres équipes. L'orga relie une partie BSE Médical à sa partie et rattache
 * des équipes BSE Médical à ses équipes : les joueurs de ces équipes ont un
 * bouton médical qui ouvre BSE Médical sur la bonne partie et la bonne équipe,
 * puis revient. Chaque tirage est journalisé avec la position du joueur.
 */

/** Code d'une partie BSE Médical : chemin dans la base Firebase, donc sans « . # $ [ ] / ». */
export const medicCodeSchema = z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Code de partie : lettres, chiffres, « - » ou « _ », 64 caractères au plus.');
/** Identifiant d'équipe BSE Médical (40 caractères au plus dans ses règles). */
export const medicTeamIdSchema = z.string().trim().min(1).max(40);

export const medicLinkSchema = z.object({
  enabled: z.boolean().default(false),
  code: z.union([medicCodeSchema, z.literal('')]).default(''),
  /** Équipe de la partie → équipe BSE Médical. Une équipe absente n'a pas de bouton médical. */
  teams: z.record(z.uuid(), medicTeamIdSchema).default({}),
  /**
   * Croix sur le symbole du joueur, en direct, pendant qu'il est dans BSE Médical (soin en
   * cours), vue de ceux qui voient déjà le joueur ; retirée à son retour. Sinon, la croix
   * n'existe que sur le replay, à l'endroit du soin.
   */
  showWhileTreating: z.boolean().default(false),
});
export type MedicLink = z.infer<typeof medicLinkSchema>;
export const DEFAULT_MEDIC_LINK: MedicLink = medicLinkSchema.parse({});
export function medicLinkOf(raw: unknown): MedicLink {
  const parsed = medicLinkSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : DEFAULT_MEDIC_LINK;
}

/** Partie BSE Médical lue dans sa base (aperçu pour le rattachement des équipes). */
export const medicGameSchema = z.object({
  code: z.string(),
  name: z.string(),
  closed: z.boolean(),
  teams: z.array(z.object({ id: z.string(), name: z.string(), color: z.string() })),
});
export type MedicGame = z.infer<typeof medicGameSchema>;

/** Ce que voit l'appelant : un joueur n'a son bouton que si son équipe est rattachée. */
export const medicAccessSchema = z.object({
  enabled: z.boolean(),
  /** Adresse de BSE Médical (paramètres ajoutés par `medicOpenUrl`). */
  appUrl: z.string(),
  code: z.string(),
  medicTeamId: z.string().nullable(),
  showWhileTreating: z.boolean(),
  /** Joueurs en train de soigner, parmi ceux que l'appelant voit (vide si l'option est coupée). */
  treating: z.array(z.uuid()),
});
export type MedicAccess = z.infer<typeof medicAccessSchema>;

/** Tirage rapporté au retour de BSE Médical. Le serveur y ajoute l'heure et la position. */
export const medicDrawSchema = z.object({
  /** Identifiant fourni par l'appareil : un renvoi (réseau coupé) ne journalise pas deux fois. */
  id: z.uuid(),
  card: z.string().trim().max(80).default(''),
  severity: z.string().trim().max(40).default(''),
  source: z.string().trim().max(40).default(''),
});
export type MedicDraw = z.infer<typeof medicDrawSchema>;

/** Contenu du journal `medic_draw` (et du webhook `medic.draw`). */
export type MedicDrawEvent = {
  drawId: string;
  membershipId: string;
  name: string;
  teamId: string | null;
  card: string;
  severity: string;
  source: string;
  /** Position connue du joueur au moment du retour (null s'il n'en a jamais envoyé). */
  position: [number, number] | null;
  positionAt: string | null;
};

/** Un soin oublié (téléphone éteint dans BSE Médical) s'efface au bout de… */
export const MEDIC_TREATING_MAX_MS = 10 * 60_000;

/** Paramètre d'adresse par lequel BSE Médical rend le tirage à MapLink. */
export const MEDIC_RETURN_PARAM = 'bseMedic';

/**
 * Adresse d'ouverture de BSE Médical en mode « ouvert depuis MapLink » : partie, équipe,
 * nom du joueur et adresse de retour. Pur.
 */
export function medicOpenUrl(appUrl: string, p: { code: string; medicTeamId: string; name: string; returnUrl: string }): string {
  const u = new URL(appUrl);
  u.searchParams.set('maplink', '1');
  u.searchParams.set('join', p.code);
  u.searchParams.set('fb', '1');
  u.searchParams.set('team', p.medicTeamId);
  u.searchParams.set('name', p.name.slice(0, 32));
  u.searchParams.set('ret', p.returnUrl);
  return u.toString();
}

/**
 * Tirage rendu par BSE Médical dans l'adresse de retour (`?bseMedic=<JSON>`), ou null.
 * Ne garde que des chaînes courtes. Pur.
 */
export function medicReturnOf(search: string): { card: string; severity: string; source: string } | null {
  const raw = new URLSearchParams(search).get(MEDIC_RETURN_PARAM);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    const s = (x: unknown, n: number) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
    if (v.drawn !== true) return null;
    return { card: s(v.card, 80), severity: s(v.severity, 40), source: s(v.source, 40) };
  } catch {
    return null;
  }
}

/** Durées d'affichage d'un tirage sur le replay, en minutes (0 = jusqu'à la fin). */
export const MEDIC_REPLAY_DURATIONS = [1, 5, 15, 60, 0] as const;
