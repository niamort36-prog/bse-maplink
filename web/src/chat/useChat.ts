import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Message, Order, SendChannelOrder, SendMessage, SendOrder } from '@bse/shared';
import { api, ApiRequestError, isTransient, speaksFor, type Identity } from '../api/client';
import type { LiveSocket } from '../live/useLiveGame';
import { newId, RETRY_MS } from '../objects/outbox';
import { readCache, writeCache } from '../offline/localCache';
import { visibleInterval } from '../map/power';
import { notify, vibrate } from '../platform/notify';
import { applyAck, applyRead, endStops, isUnread, mergeMessages, mergeOrders, ordersToAck, threadOf, upsertMessage, upsertOrder, type PendingSend, type ThreadKey } from './model';

/** File hors ligne des messages et ordres (§7) : persistée, envoyée dans l'ordre. */
const usePending = create<{ list: PendingSend[]; push: (p: PendingSend) => void; done: (p: PendingSend) => void }>()(
  persist(
    (set) => ({
      list: [],
      push: (p) => set((s) => ({ list: [...s.list, p] })),
      done: (p) => set((s) => ({ list: s.list.filter((x) => x !== p) })),
    }),
    { name: 'bse.chatOutbox', partialize: ({ list }) => ({ list }) },
  ),
);

interface Options {
  socket: LiveSocket | null;
  gameId: string | null;
  as: Identity;
  me: { membershipId: string | null; name: string; teamId: string | null; unitId: string | null };
  /** Libellés des notifications (déjà traduits). */
  labels: { order: string; stop?: string };
}

/**
 * Chat (§4.8) et ordres (§4.9) : historique REST, temps réel par socket,
 * envois via la file hors ligne, accusés, notifications et vibration.
 */
export function useChat({ socket, gameId, as, me, labels }: Options) {
  // Historique gardé localement : relisible sans réseau, même après un rechargement (§4.1).
  const cacheKey = gameId ? `bse.chat.${as}.${gameId}` : null;
  const [messages, setMessages] = useState<Message[]>(() => (cacheKey ? readCache<Message[]>(`${cacheKey}.m`, []) : []));
  const [orders, setOrders] = useState<Order[]>(() => (cacheKey ? readCache<Order[]>(`${cacheKey}.o`, []) : []));
  useEffect(() => {
    if (!cacheKey) return;
    setMessages((l) => (l.length ? l : readCache<Message[]>(`${cacheKey}.m`, [])));
    setOrders((l) => (l.length ? l : readCache<Order[]>(`${cacheKey}.o`, [])));
  }, [cacheKey]);
  useEffect(() => {
    if (cacheKey) writeCache(`${cacheKey}.m`, messages.slice(-300));
  }, [cacheKey, messages]);
  useEffect(() => {
    if (cacheKey) writeCache(`${cacheKey}.o`, orders.slice(-100));
  }, [cacheKey, orders]);
  const known = useRef(messages);
  known.current = messages;
  const pending = usePending((s) => s.list);
  const flushing = useRef(false);
  /** Dernier envoi refusé par le serveur : dit dans le chat, sinon le texte disparaîtrait sans explication. */
  const [refused, setRefused] = useState<unknown>(null);
  const meId = me.membershipId;
  /** Côté orga, pas d'accusé de lecture serveur : on compte depuis la dernière ouverture. */
  const [orgaSeenAt, setOrgaSeenAt] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    if (!gameId) return;
    const [m, o] = await Promise.all([
      api<Message[]>(`/games/${gameId}/messages`, { as }).catch(() => null),
      api<Order[]>(`/games/${gameId}/orders`, { as }).catch(() => null),
    ]);
    if (m) setMessages(m);
    if (o) setOrders(o);
  }, [gameId, as]);

  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    try {
      for (;;) {
        const p = usePending.getState().list.find((x) => x.gameId === gameId);
        if (!p || !speaksFor(as, gameId)) break;
        try {
          const path = p.type === 'message' ? 'messages' : 'channel' in p.body ? 'channel-orders' : 'orders';
          const saved = await api<Message | Order>(`/games/${p.gameId}/${path}`, { as, method: 'POST', body: p.body });
          if (p.type === 'message') setMessages((l) => upsertMessage(l, saved as Message));
          else setOrders((l) => upsertOrder(l, saved as Order));
        } catch (err) {
          // Coupure : on garde. Refus du serveur : abandonné (il arbitre).
          if (isTransient(err) || (err instanceof ApiRequestError && err.status === 401)) break;
          setRefused(err);
        }
        usePending.getState().done(p);
      }
    } finally {
      flushing.current = false;
    }
  }, [as, gameId]);

  useEffect(() => {
    if (!socket || !gameId) return;
    const onConnect = () => void flush().then(refresh);
    const onMessage = (m: Message) => {
      if (m.gameId !== gameId) return;
      setMessages((l) => upsertMessage(l, m));
      const mine = as === 'orga' ? m.senderMembershipId === null : m.senderMembershipId === meId;
      if (!mine) {
        vibrate(80);
        void notify(m.senderName, m.body, `msg-${threadOf(m, meId)}`);
      }
    };
    const onOrder = (o: Order) => {
      if (o.gameId !== gameId) return;
      setOrders((l) => upsertOrder(l, o));
      if (o.recipients.some((r) => r.membershipId === meId)) {
        vibrate([200, 100, 200]);
        void notify(`${o.kind === 'stop' ? (labels.stop ?? labels.order) : labels.order} — ${o.senderName}`, o.body, `order-${o.id}`);
      }
    };
    const onRead = (r: { messageId: string; membershipId: string }) => setMessages((l) => applyRead(l, r));
    const onAck = (a: { orderId: string; membershipId: string; ackAt: string }) => setOrders((l) => applyAck(l, a));
    const onStatus = (s: { gameId: string; status: string }) => {
      if (s.gameId === gameId && s.status !== 'paused') setOrders(endStops);
    };
    socket.on('connect', onConnect);
    socket.on('game:status', onStatus);
    socket.on('message:new', onMessage);
    socket.on('message:read', onRead);
    socket.on('order:new', onOrder);
    socket.on('order:ack', onAck);
    if (socket.connected) onConnect();
    window.addEventListener('online', onConnect);
    return () => {
      socket.off('connect', onConnect);
      socket.off('game:status', onStatus);
      socket.off('message:new', onMessage);
      socket.off('message:read', onRead);
      socket.off('order:new', onOrder);
      socket.off('order:ack', onAck);
      window.removeEventListener('online', onConnect);
    };
  }, [socket, gameId, as, meId, flush, refresh, labels.order, labels.stop]);

  const send = useCallback(
    (body: Omit<SendMessage, 'id'>): string | null => {
      if (!gameId) return null;
      const id = newId();
      setRefused(null);
      usePending.getState().push({ type: 'message', gameId, body: { ...body, id }, at: Date.now() });
      void flush();
      return id;
    },
    [gameId, flush],
  );

  /** Message reçu par un autre chemin que le serveur (radio Meshtastic, D73) : affiché et signalé. */
  const receive = useCallback(
    (m: Message) => {
      if (m.gameId !== gameId) return;
      if (known.current.some((x) => x.id === m.id)) return;
      setMessages((l) => (l.some((x) => x.id === m.id) ? l : upsertMessage(l, m)));
      vibrate(80);
      void notify(m.senderName, m.body, `msg-${threadOf(m, meId)}`);
    },
    [gameId, meId],
  );

  const sendOrder = useCallback(
    (body: Omit<SendOrder, 'id'> | Omit<SendChannelOrder, 'id'>) => {
      if (!gameId) return;
      setRefused(null);
      usePending.getState().push({ type: 'order', gameId, body: { ...body, id: newId() }, at: Date.now() });
      void flush();
    },
    [gameId, flush],
  );

  /** Marque lus les messages d'un fil (en local tout de suite, puis au serveur). */
  const markRead = useCallback(
    (ids: string[]) => {
      if (as === 'orga') {
        setOrgaSeenAt(Date.now());
        return;
      }
      if (!gameId || !meId || ids.length === 0) return;
      setMessages((l) => ids.reduce((acc, id) => applyRead(acc, { messageId: id, membershipId: meId }), l));
      void api(`/games/${gameId}/messages/read`, { as, method: 'POST', body: { ids } }).catch(() => {});
    },
    [as, gameId, meId],
  );

  const ack = useCallback(
    async (orderId: string) => {
      if (!gameId || !meId) return;
      setOrders((l) => applyAck(l, { orderId, membershipId: meId, ackAt: new Date().toISOString() }));
      await api(`/games/${gameId}/orders/${orderId}/ack`, { as, method: 'POST' }).catch(() => {});
    },
    [as, gameId, meId],
  );

  const shown = useMemo(() => (gameId ? mergeMessages(messages, pending, gameId, me) : []), [messages, pending, gameId, me]);

  const shownOrders = useMemo(() => (gameId ? mergeOrders(orders, pending, gameId, me) : []), [orders, pending, gameId, me]);

  const unread = useMemo(() => {
    const byThread = new Map<ThreadKey, number>();
    for (const m of shown) {
      const fresh = as === 'orga' ? m.senderMembershipId !== null && Date.parse(m.createdAt) > orgaSeenAt : isUnread(m, meId);
      if (fresh) byThread.set(threadOf(m, meId), (byThread.get(threadOf(m, meId)) ?? 0) + 1);
    }
    let total = 0;
    byThread.forEach((n) => (total += n));
    return { byThread, total };
  }, [shown, as, meId, orgaSeenAt]);

  const pendingCount = pending.filter((p) => p.gameId === gameId).length;
  // Un envoi raté sans coupure du temps réel (serveur qui redémarre, 429) repart tout seul.
  const waiting = pendingCount > 0;
  useEffect(() => (socket && waiting ? visibleInterval(() => void (socket.connected && flush()), RETRY_MS) : undefined), [socket, waiting, flush]);

  return { messages: shown, orders: shownOrders, refused, send, receive, sendOrder, markRead, ack, unread, toAck: ordersToAck(orders, meId), pendingCount };
}

export type ChatState = ReturnType<typeof useChat>;
