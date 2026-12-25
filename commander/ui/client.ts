import { useEffect, useState } from 'react';
import type { AppView, Link, Side } from '../src/protocol';

/** État des deux camps, poussé par le module. `null` tant que rien n'est arrivé. */
export function useApp(): { view: AppView | null; connected: boolean } {
  const [view, setView] = useState<AppView | null>(null);
  const [connected, setConnected] = useState(true);
  useEffect(() => {
    const source = new EventSource('/api/events');
    source.onopen = () => setConnected(true);
    source.onmessage = (e: MessageEvent<string>) => setView(JSON.parse(e.data) as AppView);
    // Le navigateur réessaie de lui-même.
    source.onerror = () => setConnected(false);
    return () => source.close();
  }, []);
  return { view, connected };
}

export async function send(side: Side, action: 'join' | 'leave', body: unknown = {}): Promise<void> {
  const res = await fetch(`/api/camps/${side}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  if (!res) throw new Error('Le Commandant IA ne répond plus : relancez-le.');
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message ?? `Erreur ${res.status}`);
}

export const LINK_LABEL: Record<Link, string> = { none: 'Hors partie', connecting: 'Connexion…', online: 'En liaison', offline: 'Liaison coupée', lost: 'Session perdue' };
export const linkStatus = (l: Link) => (l === 'online' ? 'online' : l === 'offline' || l === 'lost' ? 'offline' : undefined);
