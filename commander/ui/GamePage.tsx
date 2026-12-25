import { useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MlMap } from 'maplibre-gl';
import { BASEMAP_IDS, type BasemapId } from '@bse/shared';
import { arrowNames } from '@web/flags/model';
import { useFlagsLayer } from '@web/map/flagsLayer';
import { useLiveLayer } from '@web/map/liveLayer';
import { useObjectsLayer } from '@web/map/objectsLayer';
import { boundsBox, TacticalMap } from '@web/map/TacticalMap';
import { useZonesLayer } from '@web/map/zonesLayer';
import { useSettings } from '@web/state/settings';
import type { AppView, CampView, Side } from '../src/protocol';
import { LINK_LABEL, linkStatus } from './client';
import { mergeCamps } from './merge';

const BASEMAP_LABEL: Record<BasemapId, string> = { 'ign-plan': 'Plan IGN', 'ign-ortho': 'Photo aérienne', 'ign-relief': 'Relief', osm: 'OSM (secours)' };
const CHANNEL_LABEL: Record<string, string> = { team: 'Équipe', unit: 'Escouade', command: 'Commandement', orga: 'Orga', dm: 'Privé', staff: 'Staff' };
const LIMITS_LABEL = { playArea: 'Zone de jeu', bounds: 'Emprise' } as const;
const OMNISCIENT = { teamId: null, omniscient: true };
const NO_LOCKS: ReadonlySet<string> = new Set();
const noSelect = () => {};

const HIDDEN_KEY = 'bse.commander.hidden';
const readHidden = (): Side[] => {
  try {
    return JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as Side[];
  } catch {
    return [];
  }
};

const campName = (c: CampView) => c.state?.profile.team?.name ?? `Commandant ${c.side}`;
const time = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

function CampColumn({ camp }: { camp: CampView }) {
  const messages = camp.state?.messages.slice(-30).reverse() ?? [];
  return (
    <section className="panel camp">
      <div className="topbar">
        <h2>{campName(camp)}</h2>
        <span className="badge" data-status={linkStatus(camp.link)}>{LINK_LABEL[camp.link]}</span>
      </div>
      <p className="dim small">Limites : {camp.limits.source ? LIMITS_LABEL[camp.limits.source] : 'aucune, à tracer dans la console de MapLink'}</p>
      {camp.error && <p className="notice small">{camp.error}</p>}
      <h3>Ce que l'IA recevra</h3>
      <pre className="summary" tabIndex={0}>{camp.summary}</pre>
      <h3>Messages reçus</h3>
      <ul className="rows feed">
        {messages.map((m) => (
          <li key={m.id}>
            <span className="data dim">{time(m.createdAt)} {CHANNEL_LABEL[m.channel]}</span> <strong>{m.senderName}</strong> {m.body}
          </li>
        ))}
        {!messages.length && <li className="dim">Aucun message.</li>}
      </ul>
    </section>
  );
}

export function GamePage({ view }: { view: AppView }) {
  const [map, setMap] = useState<MlMap | null>(null);
  const [hidden, setHidden] = useState<Side[]>(readHidden);
  const basemap = useSettings((s) => s.basemap);
  const setSettings = useSettings((s) => s.set);
  const linked = view.camps.filter((c) => c.state);
  const shown = useMemo(() => view.camps.filter((c) => c.state && !hidden.includes(c.side)), [view, hidden]);
  const content = useMemo(() => mergeCamps(shown), [shown]);
  const teams = content.snapshot?.teams;
  const flagViewer = useMemo(() => ({ teamId: null, colors: new Map((teams ?? []).map((t) => [t.id, t.color])), names: arrowNames(teams ?? [], 'Toutes') }), [teams]);

  useZonesLayer(map, content.zones);
  useFlagsLayer(map, content.flags, flagViewer, NO_LOCKS);
  useObjectsLayer(map, content.objects, null, noSelect);
  useLiveLayer(map, content.snapshot, OMNISCIENT, shown[0]?.clockSkew ?? 0);

  // Emprise en pointillés seulement si c'est elle qui sert de limite : une zone de jeu se dessine déjà comme zone.
  const limits = shown.find((c) => c.limits.source)?.limits ?? null;
  const areasKey = JSON.stringify(limits?.areas ?? []);
  const area = useMemo(() => {
    const ring = (JSON.parse(areasKey) as [number, number][][]).flat();
    return ring.length ? { type: 'Polygon' as const, coordinates: [ring] } : null;
  }, [areasKey]);
  const fitted = useRef('');
  useEffect(() => {
    if (!map || !area || fitted.current === areasKey) return;
    fitted.current = areasKey;
    map.fitBounds(boundsBox(area), { padding: 40, duration: 0 });
  }, [map, area, areasKey]);

  const toggle = (side: Side) => {
    const next = hidden.includes(side) ? hidden.filter((s) => s !== side) : [...hidden, side];
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
    setHidden(next);
  };

  return (
    <main className="game">
      <div className="game-map">
        <TacticalMap basemap={basemap} bounds={limits?.source === 'bounds' ? area : null} onReady={setMap} />
        <div className="game-tools">
          <label className="field-inline">
            Fond
            <select value={basemap} onChange={(e) => setSettings({ basemap: e.target.value as BasemapId })}>
              {BASEMAP_IDS.map((id) => <option key={id} value={id}>{BASEMAP_LABEL[id]}</option>)}
            </select>
          </label>
          {linked.map((c) => (
            <button key={c.side} className="btn" aria-pressed={!hidden.includes(c.side)} onClick={() => toggle(c.side)}>
              {hidden.includes(c.side) ? 'Montrer' : 'Masquer'} {campName(c)}
            </button>
          ))}
        </div>
      </div>
      <div className="game-side">
        {shown.map((c) => <CampColumn key={c.side} camp={c} />)}
        {!shown.length && <p className="notice">{linked.length ? 'Camp masqué.' : 'Aucun commandant en partie : ouvrez « Commandants » pour en faire rejoindre un.'}</p>}
      </div>
    </main>
  );
}
