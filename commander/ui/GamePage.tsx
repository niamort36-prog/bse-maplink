import { useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MlMap } from 'maplibre-gl';
import { arrowNames } from '@web/flags/model';
import { useFlagsLayer } from '@web/map/flagsLayer';
import { useLiveLayer } from '@web/map/liveLayer';
import { useObjectsLayer } from '@web/map/objectsLayer';
import { boundsBox, TacticalMap } from '@web/map/TacticalMap';
import { useZonesLayer } from '@web/map/zonesLayer';
import { useSettings } from '@web/state/settings';
import type { AppView } from '../src/protocol';
import { CampColumn } from './CampColumn';
import { send, useCommand } from './client';
import { BasemapSelect, campName, useHiddenCamps } from './mapTools';
import { mergeCamps } from './merge';
import { useSpotsLayer } from './terrainLayers';

const OMNISCIENT = { teamId: null, omniscient: true };
const NO_LOCKS: ReadonlySet<string> = new Set();
const noSelect = () => {};

export function GamePage({ view }: { view: AppView }) {
  const [map, setMap] = useState<MlMap | null>(null);
  const [hidden, toggle] = useHiddenCamps();
  const [spots, setSpots] = useState(false);
  const { busy, error, run } = useCommand();
  const basemap = useSettings((s) => s.basemap);
  const linked = view.camps.filter((c) => c.state);
  const shown = useMemo(() => view.camps.filter((c) => c.state && !hidden.includes(c.side)), [view, hidden]);
  const content = useMemo(() => mergeCamps(shown), [shown]);
  const teams = content.snapshot?.teams;
  const flagViewer = useMemo(() => ({ teamId: null, colors: new Map((teams ?? []).map((t) => [t.id, t.color])), names: arrowNames(teams ?? [], 'Toutes') }), [teams]);

  useZonesLayer(map, content.zones);
  useFlagsLayer(map, content.flags, flagViewer, NO_LOCKS);
  useObjectsLayer(map, content.objects, null, noSelect);
  useSpotsLayer(map, shown, spots);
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

  return (
    <main className="game">
      <div className="game-map">
        <TacticalMap basemap={basemap} bounds={limits?.source === 'bounds' ? area : null} onReady={setMap} />
        <div className="game-tools">
          <BasemapSelect />
          <button className="btn" aria-pressed={spots} onClick={() => setSpots(!spots)}>Lieux et positions</button>
          {linked.map((c) => (
            <button key={c.side} className="btn" aria-pressed={!hidden.includes(c.side)} onClick={() => toggle(c.side)}>
              {hidden.includes(c.side) ? 'Montrer' : 'Masquer'} {campName(c)}
            </button>
          ))}
        </div>
      </div>
      <div className="game-side">
        {/* L'orga joue contre lui : ses propositions attendraient un clic que personne ne peut donner sans les lire. */}
        {linked.filter((c) => hidden.includes(c.side) && c.settings.mode === 'validation').map((c) => (
          <div key={c.side} className="notice">
            <p>{campName(c)} est masqué mais en Validation : ses ordres attendent un clic que vous ne voyez pas. Pour jouer sans lire ses plans, passez-le en Autonome.</p>
            <button className="btn" disabled={busy} onClick={() => void run(() => send(c.side, 'settings', { mode: 'autonomous' }))}>Passer {campName(c)} en Autonome</button>
          </div>
        ))}
        {error && <p className="error" role="alert">{error}</p>}
        {shown.map((c) => <CampColumn key={c.side} camp={c} />)}
        {!shown.length && <p className="notice">{linked.length ? 'Camp masqué.' : 'Aucun commandant en partie : ouvrez « Commandants » pour en faire rejoindre un.'}</p>}
      </div>
    </main>
  );
}
