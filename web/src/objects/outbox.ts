import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { CreateMapObject, MapObject, UpdateMapObject } from '@bse/shared';

/**
 * File d'attente hors ligne des marqueurs et dessins (§7). Chaque action est
 * appliquée tout de suite à l'écran, gardée sur l'appareil, puis envoyée dès
 * que le réseau revient. Une pose porte son propre id : la renvoyer deux fois
 * ne crée pas de doublon côté serveur.
 */
export type OutboxOp =
  | { op: 'create'; gameId: string; id: string; body: CreateMapObject & { id: string }; at: number }
  | { op: 'update'; gameId: string; id: string; body: UpdateMapObject; at: number }
  | { op: 'delete'; gameId: string; id: string; at: number };

/** Nouvel essai d'un envoi resté en attente alors que le temps réel est là. */
export const RETRY_MS = 10_000;

/** Ce que l'écran affiche : l'objet, et s'il attend encore le serveur. */
export type ShownObject = MapObject & { pending?: boolean };

interface OutboxState {
  ops: OutboxOp[];
  push: (op: OutboxOp) => void;
  done: (op: OutboxOp) => void;
}

export const useOutbox = create<OutboxState>()(
  persist(
    (set) => ({
      ops: [],
      push: (op) => set((s) => ({ ops: [...s.ops, op] })),
      done: (op) => set((s) => ({ ops: s.ops.filter((o) => o !== op) })),
    }),
    { name: 'bse.outbox', partialize: ({ ops }) => ({ ops }) },
  ),
);

/** Rejoue les actions en attente par-dessus la dernière version reçue du serveur. Pur. */
export function applyOutbox(
  server: ReadonlyMap<string, MapObject>,
  ops: readonly OutboxOp[],
  gameId: string,
  owner: { membershipId: string | null; name: string; teamId: string | null; unitId: string | null },
): ShownObject[] {
  const shown = new Map<string, ShownObject>(server);
  for (const o of ops) {
    if (o.gameId !== gameId) continue;
    const at = new Date(o.at).toISOString();
    if (o.op === 'create') {
      if (shown.has(o.id)) continue; // déjà reçu du serveur
      const b = o.body;
      shown.set(o.id, {
        id: o.id,
        gameId,
        kind: b.kind,
        geometry: b.geometry,
        style: {
          iconKey: null,
          affiliation: 'unknown',
          color: '#FFD24D',
          width: 3,
          dashed: false,
          pattern: 'none',
          fill: false,
          fillPattern: 'solid',
          arrowStyle: 'line',
          fillOpacity: 0.2,
          radius: null,
          ...b.style,
          photoId: b.style.photoId ?? null,
          showTime: b.style.showTime ?? true,
        },
        label: b.label ?? '',
        comment: b.comment ?? '',
        shareScope: b.shareScope ?? 'team',
        teamId: b.teamId ?? owner.teamId,
        unitId: owner.unitId,
        recipientMembershipId: b.recipientMembershipId ?? null,
        ownerMembershipId: owner.membershipId,
        ownerName: owner.name,
        createdAt: at,
        updatedAt: at,
        pending: true,
      });
    } else if (o.op === 'update') {
      const cur = shown.get(o.id);
      if (!cur) continue;
      const { style, ...rest } = o.body;
      shown.set(o.id, { ...cur, ...rest, style: { ...cur.style, ...(style ?? {}) }, updatedAt: at, pending: true });
    } else {
      shown.delete(o.id);
    }
  }
  return [...shown.values()];
}

/** UUID v4, y compris hors contexte sécurisé (crypto.randomUUID n'existe qu'en HTTPS). */
export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
