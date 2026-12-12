import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { MESH_PORT } from '@bse/shared';
import { connectMeshRadio, type MeshLink } from '../platform/meshRadio';
import { readFromRadio, sendPacket, wantConfig } from './proto';

/**
 * Module Meshtastic relié à l'appareil (D73) : une seule liaison pour toute
 * l'app, qui survit à la fermeture de sa fenêtre. Les trames de notre port
 * sont remises aux abonnés (useMesh) ; le reste du trafic du maillage est ignoré.
 */
export type MeshStatus = 'off' | 'connecting' | 'on';

interface MeshState {
  status: MeshStatus;
  device: string | null;
  /** Nœuds du maillage connus du module. */
  nodes: number;
  sent: number;
  heard: number;
  relayed: number;
  lastHeardAt: number | null;
  error: string | null;
  bump: (k: 'sent' | 'heard' | 'relayed') => void;
}

export const useMeshState = create<MeshState>()((set) => ({
  status: 'off',
  device: null,
  nodes: 0,
  sent: 0,
  heard: 0,
  relayed: 0,
  lastHeardAt: null,
  error: null,
  bump: (k) => set((s) => ({ [k]: s[k] + 1, ...(k === 'heard' ? { lastHeardAt: Date.now() } : {}) })),
}));

/** Réglages de l'appareil (pas des données de partie). */
interface MeshSettings {
  /** Émettre ma position et mon statut par la radio. */
  share: boolean;
  /** Intervalle entre deux positions émises (le canal LoRa est lent et partagé). */
  intervalSec: number;
  /** Reverser au serveur ce que j'entends, quand j'ai du réseau. */
  relay: boolean;
  set: (p: Partial<Omit<MeshSettings, 'set'>>) => void;
}

export const useMeshSettings = create<MeshSettings>()(
  persist((set) => ({ share: true, intervalSec: 120, relay: true, set: (p) => set(p) }), { name: 'bse.meshSettings' }),
);

type Listener = (payload: Uint8Array) => void;
const listeners = new Set<Listener>();
let link: MeshLink | null = null;
const known = new Set<number>();

export function onMeshFrame(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function frame(bytes: Uint8Array) {
  let msg;
  try {
    msg = readFromRadio(bytes);
  } catch {
    return;
  }
  if (msg.kind === 'nodeInfo') {
    known.add(msg.num);
    useMeshState.setState({ nodes: known.size });
  } else if (msg.kind === 'packet' && msg.portnum === MESH_PORT) {
    if (!known.has(msg.from)) {
      known.add(msg.from);
      useMeshState.setState({ nodes: known.size });
    }
    for (const fn of listeners) fn(msg.payload);
  }
}

// En dev, comme `window.__bseMap` : simuler une trame reçue du module sans matériel.
if (import.meta.env.DEV) (window as unknown as { __bseMeshFrame: typeof frame }).__bseMeshFrame = frame;

const randomId = () => crypto.getRandomValues(new Uint32Array(1))[0]!;

export async function connectMesh(): Promise<void> {
  if (link || useMeshState.getState().status === 'connecting') return;
  useMeshState.setState({ status: 'connecting', error: null });
  try {
    known.clear();
    link = await connectMeshRadio(frame, () => {
      link = null;
      useMeshState.setState({ status: 'off', error: 'lost' });
    });
    useMeshState.setState({ status: 'on', device: link.name, nodes: 0 });
    // Le module nous envoie alors ce qu'il sait (nœuds…), puis le trafic au fil de l'eau.
    await link.write(wantConfig(randomId()));
  } catch (err) {
    link = null;
    // Fenêtre de choix fermée sans rien choisir : pas une erreur à afficher.
    const cancelled = err instanceof Error && /cancel|NotFoundError|chooser/i.test(`${err.name} ${err.message}`);
    useMeshState.setState({ status: 'off', error: cancelled ? null : err instanceof Error ? err.message : String(err) });
  }
}

export async function disconnectMesh(): Promise<void> {
  const l = link;
  link = null;
  useMeshState.setState({ status: 'off', error: null });
  await l?.disconnect();
}

/** Diffuse une trame (déjà chiffrée) à tout le maillage. */
export async function broadcastMesh(payload: Uint8Array): Promise<boolean> {
  if (!link) return false;
  await link.write(sendPacket({ payload, portnum: MESH_PORT, id: randomId() }));
  useMeshState.getState().bump('sent');
  return true;
}
