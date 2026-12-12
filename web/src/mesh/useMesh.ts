import { useCallback, useEffect, useRef, useState } from 'react';
import { decodeMeshMessage, encodeMeshMessage, type LiveSnapshot, type MeshKey, type MeshMessage, type PlayerStatus } from '@bse/shared';
import { api } from '../api/client';
import type { LiveEvent } from '../live/reducer';
import type { LiveSocket } from '../live/useLiveGame';
import { importMeshKey, open, seal } from './crypto';
import { broadcastMesh, onMeshFrame, useMeshSettings, useMeshState } from './meshSession';
import { enqueue, shouldSendPosition } from './model';

type Fix = { lon: number; lat: number; accuracy?: number | null };
type Queued = MeshMessage & { key: string };

const keyCache = (gameId: string) => `bse.mesh.${gameId}`;
const msgKey = (m: MeshMessage) => (m.kind === 'position' ? `${m.membershipId}|p|${m.at}` : `${m.membershipId}|s|${m.at}`);

/**
 * Relais Meshtastic dans une partie (D73) :
 * - j'émets ma position (à l'intervalle choisi) et mon statut, chiffrés avec la clé de l'équipe ;
 * - ce que j'entends des équipiers s'affiche sur ma carte, même sans réseau ;
 * - si j'ai du réseau, je le reverse au serveur (sinon je le garde pour plus tard).
 * Le serveur reste l'arbitre : il vérifie l'équipe, l'âge et les doublons.
 */
export function useMesh({
  gameId,
  teamId,
  membershipId,
  socket,
  online,
  fix,
  clockSkew,
  snapshot,
  dispatch,
}: {
  gameId: string | null;
  teamId: string | null;
  membershipId: string | null;
  socket: LiveSocket | null;
  online: boolean;
  fix: Fix | null;
  clockSkew: number;
  snapshot: LiveSnapshot | null;
  dispatch: (e: LiveEvent) => void;
}) {
  const radioOn = useMeshState((s) => s.status === 'on');
  const { share, intervalSec, relay } = useMeshSettings();
  const [key, setKey] = useState<{ teamId: string; crypto: CryptoKey } | null>(null);
  const [hasKey, setHasKey] = useState(false);
  const queue = useRef<Queued[]>([]);
  const lastSent = useRef<{ at: number; at_pos: [number, number] } | null>(null);
  const live = useRef({ snapshot, socket, online, relay, dispatch, membershipId });
  live.current = { snapshot, socket, online, relay, dispatch, membershipId };

  // Clé de l'équipe : gardée sur l'appareil pour servir hors réseau.
  useEffect(() => {
    if (!gameId || !teamId) return;
    let cancelled = false;
    const use = async (k: MeshKey) => {
      if (k.teamId !== teamId) return;
      const crypto = await importMeshKey(k.key);
      if (!cancelled) {
        setKey({ teamId, crypto });
        setHasKey(true);
      }
    };
    try {
      const cached = JSON.parse(localStorage.getItem(keyCache(gameId)) ?? 'null') as MeshKey | null;
      if (cached) void use(cached);
    } catch {
      // cache illisible : on redemandera
    }
    if (online) {
      void api<MeshKey>(`/games/${gameId}/mesh-key`, { as: 'player' })
        .then((k) => {
          localStorage.setItem(keyCache(gameId), JSON.stringify(k));
          return use(k);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [gameId, teamId, online]);

  const sendToServer = useCallback((m: MeshMessage) => {
    const { socket: s, relay: r } = live.current;
    if (!r) return;
    if (!s?.connected) {
      queue.current = enqueue(queue.current, { ...m, key: msgKey(m) });
      return;
    }
    s.emit('mesh:relay', m, (res) => {
      if (res.ok) useMeshState.getState().bump('relayed');
    });
  }, []);

  // Réception : trames de notre port, déchiffrées avec la clé de l'équipe.
  useEffect(() => {
    if (!key) return;
    return onMeshFrame((payload) => {
      void open(key.crypto, key.teamId, payload).then((plain) => {
        const m = plain ? decodeMeshMessage(plain) : null;
        if (!m || m.membershipId === live.current.membershipId) return;
        useMeshState.getState().bump('heard');
        const member = live.current.snapshot?.members.find((x) => x.membershipId === m.membershipId);
        if (m.kind === 'position') {
          const known = member?.position ? Date.parse(member.position.recordedAt) : 0;
          if (m.at > known) {
            live.current.dispatch({
              type: 'position',
              membershipId: m.membershipId,
              position: { lon: m.lon, lat: m.lat, accuracy: m.accuracy, heading: null, recordedAt: new Date(m.at).toISOString() },
            });
          }
        } else if (member && member.status !== m.status) {
          live.current.dispatch({ type: 'status', membershipId: m.membershipId, status: m.status });
        }
        sendToServer(m);
      });
    });
  }, [key, sendToServer]);

  // Retour du réseau : ce qu'on a entendu entre-temps part au serveur (replay, carte des orgas).
  useEffect(() => {
    if (!socket) return;
    const flush = () => {
      const items = queue.current;
      queue.current = [];
      for (const { key: _k, ...m } of items) sendToServer(m as MeshMessage);
    };
    socket.on('connect', flush);
    if (socket.connected) flush();
    return () => {
      socket.off('connect', flush);
    };
  }, [socket, sendToServer]);

  const emit = useCallback(
    async (m: MeshMessage) => {
      if (!key) return false;
      return broadcastMesh(await seal(key.crypto, key.teamId, encodeMeshMessage(m))).catch(() => false);
    },
    [key],
  );

  // Ma position : à l'intervalle choisi (vérifié aussi à chaque nouveau relevé).
  const fixRef = useRef(fix);
  fixRef.current = fix;
  useEffect(() => {
    if (!radioOn || !share || !key || !membershipId) return;
    const tick = () => {
      const f = fixRef.current;
      if (!f) return;
      const now = Date.now();
      const pos: [number, number] = [f.lon, f.lat];
      if (!shouldSendPosition(lastSent.current, now, pos, intervalSec * 1000)) return;
      lastSent.current = { at: now, at_pos: pos };
      void emit({ kind: 'position', membershipId, lon: f.lon, lat: f.lat, accuracy: f.accuracy ?? null, at: now + clockSkew });
    };
    tick();
    const id = setInterval(tick, 5000);
    return () => clearInterval(id);
  }, [radioOn, share, key, membershipId, intervalSec, emit, clockSkew]);

  /** Mon statut change (vivant, touché…) : les équipiers hors réseau le savent aussi. */
  const sendStatus = useCallback(
    (status: PlayerStatus) => {
      if (!radioOn || !share || !membershipId) return;
      void emit({ kind: 'status', membershipId, status, at: Date.now() + clockSkew });
    },
    [radioOn, share, membershipId, emit, clockSkew],
  );

  return { hasKey, sendStatus };
}
