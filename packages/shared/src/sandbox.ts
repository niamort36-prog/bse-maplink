import { z } from 'zod';
import { LEVEL } from './roles.js';
import type { MapObject, MapObjectKind } from './map-objects.js';

/*
 * Sandbox (D125) : une carte à plusieurs pour préparer un plan, hors partie.
 * Ni position partagée, ni replay. Celui qui l'ouvre (l'hôte) est commandant
 * de sa seule équipe et peut bloquer des options aux personnes invitées.
 */

/** Durée de vie d'un sandbox ; les plans gardés sur l'appareil ou en fichier lui survivent. */
export const SANDBOX_DAYS = 7;

/** Options que l'hôte peut bloquer. Icônes, tracés, photos, éléments des autres et chargement : refusés par le serveur aussi. */
export const SANDBOX_RIGHTS = ['icons', 'drawings', 'photos', 'editOthers', 'plans', 'measure', 'route', 'lineOfSight'] as const;
export type SandboxRight = (typeof SANDBOX_RIGHTS)[number];
export const sandboxRightsSchema = z.object({ blocked: z.array(z.enum(SANDBOX_RIGHTS)).max(20) });

/** Lit les options bloquées (rangées avec les outils retirés d'une partie, D95), sans rien d'inconnu. */
export function sandboxBlockedOf(settings: unknown): SandboxRight[] {
  const raw = (settings as { disabledFeatures?: unknown } | null)?.disabledFeatures;
  return Array.isArray(raw) ? SANDBOX_RIGHTS.filter((r) => raw.includes(r)) : [];
}

const rightOf = (kind: MapObjectKind): SandboxRight => (kind === 'photo' ? 'photos' : kind === 'marker' ? 'icons' : 'drawings');

/** Poser ce type d'élément. L'hôte peut tout. Pur. */
export function sandboxCanDraw(level: number, kind: MapObjectKind, blocked: readonly string[]): boolean {
  return level <= LEVEL.commander || !blocked.includes(rightOf(kind));
}

/** Modifier ou supprimer un élément visible : le plan se fait à plusieurs, sauf si l'hôte réserve chacun à son auteur. Pur. */
export function sandboxCanEdit(actor: { membershipId: string; level: number }, obj: Pick<MapObject, 'kind' | 'ownerMembershipId'>, blocked: readonly string[]): boolean {
  if (actor.level <= LEVEL.commander) return true;
  return sandboxCanDraw(actor.level, obj.kind, blocked) && (obj.ownerMembershipId === actor.membershipId || !blocked.includes('editOthers'));
}

/* ---------- Sandbox d'une partie (D126) ---------- */

/** Statuts d'une partie où l'on peut ouvrir ou rejoindre son sandbox : dès les inscriptions, jusqu'à la fin. */
export const SANDBOX_GAME_STATUSES = ['open', 'running', 'paused'] as const;
export const sandboxAllowedIn = (status: string | undefined): boolean => (SANDBOX_GAME_STATUSES as readonly string[]).includes(status ?? '');

const memberIds = z.array(z.uuid()).max(300);
export const createGameSandboxSchema = z.object({
  name: z.string().trim().max(60).optional(),
  /** Membres de son équipe dans la partie, invités dès l'ouverture. */
  membershipIds: memberIds.default([]),
});
export const inviteToSandboxSchema = z.object({ membershipIds: memberIds.min(1) });

/** Un sandbox de la partie auquel l'appelant a accès. */
export const gameSandboxSchema = z.object({ id: z.uuid(), name: z.string(), hostName: z.string(), mine: z.boolean(), /** Participants, par leur identifiant dans la partie. */ membershipIds: z.array(z.uuid()) });
export type GameSandbox = z.infer<typeof gameSandboxSchema>;

type Comparable = Pick<MapObject, 'kind' | 'geometry' | 'label'>;
const sameKey = (o: Comparable) => JSON.stringify([o.kind, o.geometry.coordinates, o.label]);

/** Éléments du sandbox à proposer pour la partie : ni photos, ni éléments privés ; `already` s'il s'y trouve déjà. Pur. */
export function importable<T extends Comparable & Pick<MapObject, 'shareScope'>>(objects: readonly T[], inGame: readonly Comparable[]): Array<{ object: T; already: boolean }> {
  const known = new Set(inGame.map(sameKey));
  return objects.filter((o) => o.kind !== 'photo' && o.shareScope === 'team').map((object) => ({ object, already: known.has(sameKey(object)) }));
}

/* ---------- Plans gardés ou partagés ---------- */

export const PLAN_FORMAT = 'bse-maplink-plan';
export const PLAN_MAX_OBJECTS = 1000;

/** Un plan : les éléments de la carte, sans auteur ni partage. Chaque élément est vérifié au chargement. */
export const planSchema = z.object({
  format: z.literal(PLAN_FORMAT),
  version: z.literal(1),
  name: z.string().trim().min(1).max(60),
  savedAt: z.string(),
  objects: z.array(z.record(z.string(), z.unknown())).max(PLAN_MAX_OBJECTS),
});
export type Plan = z.infer<typeof planSchema>;

export const loadPlanSchema = z.object({
  objects: planSchema.shape.objects,
  /** Vrai : remplace ce qui est sur la carte (hôte seulement). */
  replace: z.boolean().default(false),
});

/** Le plan à garder : ce que tout le groupe voit. Ni photos (images trop lourdes), ni éléments privés. Pur. */
export function planOf(name: string, objects: readonly MapObject[], savedAt: string): Plan {
  return {
    format: PLAN_FORMAT,
    version: 1,
    name,
    savedAt,
    objects: objects
      .filter((o) => o.kind !== 'photo' && o.shareScope === 'team')
      .map(({ kind, geometry, style, label, comment }) => ({ kind, geometry, style, label, comment })),
  };
}
