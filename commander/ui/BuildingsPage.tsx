import { useEffect, useMemo, useRef, useState } from 'react';
import type { GeoJSONSource, Map as MlMap, MapMouseEvent } from 'maplibre-gl';
import type { LonLat } from '@web/objects/geometry';
import { boundsBox, TacticalMap } from '@web/map/TacticalMap';
import { useZonesLayer } from '@web/map/zonesLayer';
import { useSettings } from '@web/state/settings';
import { insideRing } from '../src/limits';
import type { AppView } from '../src/protocol';
import { send, useCommand } from './client';
import { BasemapSelect, useHiddenCamps } from './mapTools';
import { mergeCamps } from './merge';
import { BUILDINGS, useBuildingsLayer, useCoverLayer, useSpotsLayer, useTerrain } from './terrainLayers';

const LASSO = 'lasso';
/** Limite d'un envoi, côté module. */
const BATCH = 2000;
const NONE: ReadonlySet<string> = new Set();
const day = (iso: string) => new Date(iso).toLocaleDateString('fr-FR');

export function BuildingsPage({ view }: { view: AppView }) {
  const [map, setMap] = useState<MlMap | null>(null);
  const basemap = useSettings((s) => s.basemap);
  const [hidden] = useHiddenCamps();
  const [cover, setCover] = useState(false);
  const [spots, setSpots] = useState(false);
  const [lasso, setLasso] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(NONE);
  const { busy, error, run } = useCommand();
  const terrain = useTerrain(view.terrain?.version);
  const shown = useMemo(() => view.camps.filter((c) => c.state && !hidden.includes(c.side)), [view, hidden]);
  const zonesKey = JSON.stringify(mergeCamps(shown).zones);
  const zones = useMemo(() => JSON.parse(zonesKey) as ReturnType<typeof mergeCamps>['zones'], [zonesKey]);

  useCoverLayer(map, terrain, cover);
  useBuildingsLayer(map, terrain, picked);
  useZonesLayer(map, zones);
  useSpotsLayer(map, shown, spots);

  const limits = view.camps.find((c) => c.limits.source)?.limits ?? null;
  const areasKey = JSON.stringify(view.camps.flatMap((c) => c.limits.areas));
  const area = useMemo(() => {
    const ring = (JSON.parse(areasKey) as LonLat[][]).flat();
    return ring.length ? { type: 'Polygon' as const, coordinates: [ring] } : null;
  }, [areasKey]);
  const fitted = useRef('');
  useEffect(() => {
    if (!map || !area || fitted.current === areasKey) return;
    fitted.current = areasKey;
    map.fitBounds(boundsBox(area), { padding: 40, duration: 0 });
  }, [map, area, areasKey]);

  const change = (ids: readonly string[], open: boolean) =>
    run(async () => {
      for (let i = 0; i < ids.length; i += BATCH) await send(null, 'buildings', { ids: ids.slice(i, i + BATCH), open });
    });
  const changeRef = useRef(change);
  changeRef.current = change;

  // Un clic change un bâtiment.
  useEffect(() => {
    if (!map || lasso) return;
    const at = (e: MapMouseEvent) => {
      if (!map.getLayer(BUILDINGS)) return undefined;
      const { x, y } = e.point;
      // Quelques pixels de marge : une cabane est minuscule à cette échelle.
      return (map.queryRenderedFeatures([x, y], { layers: [BUILDINGS] })[0] ?? map.queryRenderedFeatures([[x - 4, y - 4], [x + 4, y + 4]], { layers: [BUILDINGS] })[0])?.properties as { id: string; open: boolean } | undefined;
    };
    const click = (e: MapMouseEvent) => {
      const b = at(e);
      if (b) void changeRef.current([b.id], !b.open);
    };
    const move = (e: MapMouseEvent) => (map.getCanvas().style.cursor = at(e) ? 'pointer' : '');
    map.on('click', click);
    map.on('mousemove', move);
    return () => {
      map.off('click', click);
      map.off('mousemove', move);
      map.getCanvas().style.cursor = '';
    };
  }, [map, lasso]);

  // Le lasso entoure des bâtiments ; l'orga dit ensuite quoi en faire.
  useEffect(() => {
    if (!map || !lasso || !terrain) return;
    let ring: LonLat[] | null = null;
    const draw = () => {
      const data = { type: 'FeatureCollection' as const, features: ring && ring.length > 1 ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: [...ring, ring[0]!] } }] : [] };
      const source = map.getSource(LASSO) as GeoJSONSource | undefined;
      if (source) return void source.setData(data);
      map.addSource(LASSO, { type: 'geojson', data });
      map.addLayer({ id: LASSO, type: 'line', source: LASSO, paint: { 'line-color': '#c9a23a', 'line-width': 3 } });
    };
    const down = (e: MapMouseEvent) => {
      ring = [[e.lngLat.lng, e.lngLat.lat]];
      setPicked(NONE);
    };
    const move = (e: MapMouseEvent) => {
      if (!ring) return;
      ring.push([e.lngLat.lng, e.lngLat.lat]);
      draw();
    };
    const up = () => {
      const closed = ring;
      ring = null;
      draw();
      if (!closed || closed.length < 3) return;
      setPicked(new Set(terrain.buildings.features.filter((f) => insideRing(f.geometry.coordinates[0]![0]!, closed)).map((f) => (f.properties as { id: string }).id)));
    };
    map.dragPan.disable();
    map.getCanvas().style.cursor = 'crosshair';
    map.on('mousedown', down);
    map.on('mousemove', move);
    // Relâché hors de la carte : le tracé se ferme quand même.
    window.addEventListener('mouseup', up);
    return () => {
      map.dragPan.enable();
      map.getCanvas().style.cursor = '';
      map.off('mousedown', down);
      map.off('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, [map, lasso, terrain]);

  const apply = (open: boolean) =>
    void change([...picked], open).then((ok) => {
      if (ok) setPicked(NONE);
    });

  const t = view.terrain;
  return (
    <main className="buildings">
      <div className="game-map">
        <TacticalMap basemap={basemap} bounds={limits?.source === 'bounds' ? area : null} onReady={setMap} />
        <div className="game-tools">
          <BasemapSelect />
          <button className="btn" aria-pressed={lasso} disabled={!t?.buildings} onClick={() => { setLasso(!lasso); setPicked(NONE); }}>Lasso</button>
          <button className="btn" aria-pressed={cover} onClick={() => setCover(!cover)}>Bois et eau</button>
          <button className="btn" aria-pressed={spots} onClick={() => setSpots(!spots)}>Lieux et positions</button>
        </div>
      </div>
      <aside className="game-side">
        <section className="panel">
          <h2>Bâtiments</h2>
          {!limits ? (
            <p className="notice">Aucune limite de terrain : faites rejoindre un commandant, puis tracez une zone de jeu ou l'emprise dans la console de MapLink.</p>
          ) : (
            <>
              <p className="count"><strong>{t?.open ?? 0}</strong> ouvert{(t?.open ?? 0) > 1 ? 's' : ''} sur {t?.buildings ?? 0}</p>
              <p className="legend"><span className="key-open" /> On peut entrer <span className="key-closed" /> Interdit</p>
              {picked.size > 0 ? (
                <div className="picked">
                  <p>{picked.size} bâtiment{picked.size > 1 ? 's' : ''} entouré{picked.size > 1 ? 's' : ''}</p>
                  <div className="modes">
                    <button className="btn btn-primary" disabled={busy} onClick={() => apply(true)}>On peut entrer</button>
                    <button className="btn btn-danger" disabled={busy} onClick={() => apply(false)}>Interdit</button>
                    <button className="btn" disabled={busy} onClick={() => setPicked(NONE)}>Annuler</button>
                  </div>
                </div>
              ) : (
                <p>{lasso ? 'Entourez des bâtiments en gardant le bouton de la souris appuyé.' : 'Cliquez un bâtiment pour changer son état.'}</p>
              )}
              <p className="small dim">Vos choix valent pour les deux camps, restent sur ce PC et resservent à chaque partie au même endroit.</p>
            </>
          )}
          {error && <p className="error small" role="alert">{error}</p>}
        </section>
        <section className="panel">
          <h2>Terrain</h2>
          {t?.status === 'loading' && <p role="status">Téléchargement et analyse en cours…</p>}
          {t?.status === 'error' && <p className="error" role="alert">{t.error}</p>}
          {t?.status === 'none' && <p className="dim">Analysé dès que les limites sont connues.</p>}
          {t?.status === 'ready' && t.fetchedAt && <p>Analysé, données du {day(t.fetchedAt)}.</p>}
          {t?.reliefOnly && <p className="notice small">Hors de France : relief seul. Ni bâtiments, ni bois, ni routes ne sont connus ici.</p>}
          <button className="btn" disabled={busy || !limits || t?.status === 'loading'} onClick={() => void run(() => send(null, 'terrain'))}>Télécharger à nouveau</button>
          <p className="small dim">Sources : BD TOPO® IGN (Licence Ouverte), relief Terrain Tiles (Mapzen, AWS Open Data). La carte peut être ancienne : un joueur sur place a raison contre elle.</p>
        </section>
      </aside>
    </main>
  );
}
