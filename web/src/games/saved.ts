import { playerProfileSchema, REPLAY_FILE_FORMAT, type ReplayFile } from '@bse/shared';
import { apiBlob } from '../api/client';
import type { PastGame } from '../state/playerSession';

/*
 * Replays gardés sur l'appareil (D128) : ils restent après l'effacement de la partie par le serveur et se
 * lisent hors réseau. Le fichier d'export les emporte avec mes informations, sans aucun jeton de session.
 */
const CACHE = 'bse-replays';
/** Clé du cache seulement : rien n'est jamais demandé à cette adresse. */
const urlOf = (gameId: string) => `https://replay.invalid/${gameId}`;

const put = async (gameId: string, body: Blob) => (await caches.open(CACHE)).put(urlOf(gameId), new Response(body, { headers: { 'content-type': 'application/json' } }));
const savedBlob = async (gameId: string) => (typeof caches === 'undefined' ? undefined : (await (await caches.open(CACHE)).match(urlOf(gameId)))?.blob());

export async function saveReplay(gameId: string, token: string): Promise<void> {
  await put(gameId, await apiBlob('/me/replay/export', token));
  // Demande au navigateur de ne pas l'effacer de lui-même quand la place manque.
  void navigator.storage?.persist?.().catch(() => false);
}

export async function savedReplay(gameId: string): Promise<ReplayFile | null> {
  const blob = await savedBlob(gameId);
  return blob ? (JSON.parse(await blob.text()) as ReplayFile) : null;
}

export async function deleteReplay(gameId: string): Promise<void> {
  if (typeof caches !== 'undefined') await (await caches.open(CACHE)).delete(urlOf(gameId));
}

const FORMAT = 'bse-joueur';

/** Mes parties terminées en un fichier : mes informations, et les replays gardés. Assemblé par morceaux, sans tout lire en mémoire. */
export async function exportPast(past: readonly PastGame[]): Promise<Blob> {
  const parts: BlobPart[] = [`{"format":"${FORMAT}","version":1,"games":[`];
  for (const [i, g] of past.entries()) {
    const replay = g.saved ? await savedBlob(g.profile.game.id) : undefined;
    parts.push(`${i ? ',' : ''}${JSON.stringify({ profile: g.profile, endedAt: g.endedAt, purgeAt: g.purgeAt }).slice(0, -1)},"replay":`, replay ?? 'null', '}');
  }
  parts.push(']}');
  return new Blob(parts, { type: 'application/json' });
}

/** Relit ce fichier sur un autre appareil ; lève une erreur si ce n'en est pas un. */
export async function importPast(text: string): Promise<PastGame[]> {
  const data = JSON.parse(text) as { format?: string; version?: number; games?: Array<{ profile: unknown; endedAt?: unknown; purgeAt?: unknown; replay?: Partial<ReplayFile> | null }> };
  if (data.format !== FORMAT || data.version !== 1 || !Array.isArray(data.games)) throw new Error('format');
  const date = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);
  const list = data.games.map((g) => ({ g, past: { token: null, profile: playerProfileSchema.parse(g.profile), endedAt: date(g.endedAt), purgeAt: date(g.purgeAt) } as PastGame }));
  for (const { g, past } of list) {
    if (g.replay?.format !== REPLAY_FILE_FORMAT || !g.replay.meta || !g.replay.tracks) continue;
    await put(past.profile.game.id, new Blob([JSON.stringify(g.replay)]));
    past.saved = true;
  }
  return list.map((x) => x.past);
}
