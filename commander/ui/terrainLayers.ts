import { useEffect, useRef, useState } from 'react';
import { Popup, type GeoJSONSource, type Map as MlMap, type MapLayerMouseEvent } from 'maplibre-gl';
import type { LonLat } from '@web/objects/geometry';
import { whenStyleReady } from '@web/map/whenReady';
import type { CampView } from '../src/protocol';
import type { Terrain } from '../src/terrain/terrain';

export type TerrainMap = ReturnType<Terrain['mapData']>;

/** Géométries du terrain, relues quand le module annonce une nouvelle version. */
export function useTerrain(version: number | undefined): TerrainMap | null {
  const [data, setData] = useState<TerrainMap | null>(null);
  useEffect(() => {
    if (version === undefined) return;
    const stop = new AbortController();
    fetch('/api/terrain', { signal: stop.signal })
      .then((r) => r.json() as Promise<TerrainMap | null>)
      .then(setData)
      .catch(() => {
        // Module arrêté : l'app le signale déjà, et la carte garde ce qu'elle montre.
      });
    return () => stop.abort();
  }, [version]);
  return data;
}

type Collection = { type: 'FeatureCollection'; features: object[] };
const EMPTY: Collection = { type: 'FeatureCollection', features: [] };
type Layer = Parameters<MlMap['addLayer']>[0];

/** Dessine des couches GeoJSON, remises après chaque changement de fond. */
function useLayers(map: MlMap | null, id: string, data: Collection, layers: readonly Layer[], images?: (map: MlMap) => void): void {
  const state = useRef({ data, images });
  state.current = { data, images };
  const redraw = useRef<() => void>(() => {});
  useEffect(() => {
    if (!map) return;
    const draw = () => {
      if (!whenStyleReady(map, draw)) return;
      state.current.images?.(map);
      const source = map.getSource(id) as GeoJSONSource | undefined;
      const content = state.current.data as Parameters<GeoJSONSource['setData']>[0];
      if (source) return void source.setData(content);
      map.addSource(id, { type: 'geojson', data: content });
      for (const l of layers) map.addLayer(l);
    };
    redraw.current = draw;
    map.on('style.load', draw);
    draw();
    return () => {
      redraw.current = () => {};
      map.off('style.load', draw);
    };
    // Couches fixes : seules les données changent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);
  useEffect(() => redraw.current(), [data]);
}

export const BUILDINGS = 'terrain-buildings';
const COVER = 'terrain-cover';
const SPOTS = 'terrain-spots';
const OK = '#4dcc66';
const NO = '#ff4d4d';

export function useCoverLayer(map: MlMap | null, terrain: TerrainMap | null, shown: boolean): void {
  useLayers(map, COVER, shown && terrain ? terrain.cover : EMPTY, [
    { id: COVER, type: 'fill', source: COVER, paint: { 'fill-color': ['match', ['get', 'kind'], 'water', '#3b82f6', '#2f9e44'], 'fill-opacity': 0.35 } },
  ]);
}

/** Vert plein et cerclé de blanc : on peut entrer. Rouge léger : interdit. La nuance ne tient pas qu'à la couleur. */
export function useBuildingsLayer(map: MlMap | null, terrain: TerrainMap | null, selected: ReadonlySet<string>): void {
  const [data, setData] = useState<Collection>(EMPTY);
  useEffect(() => {
    setData(terrain ? { type: 'FeatureCollection', features: terrain.buildings.features.map((f) => ({ ...f, properties: { ...f.properties, picked: selected.has((f.properties as { id: string }).id) } })) } : EMPTY);
  }, [terrain, selected]);
  useLayers(map, BUILDINGS, data, [
    { id: BUILDINGS, type: 'fill', source: BUILDINGS, paint: { 'fill-color': ['case', ['get', 'open'], OK, NO], 'fill-opacity': ['case', ['get', 'open'], 0.75, 0.3] } },
    { id: `${BUILDINGS}-line`, type: 'line', source: BUILDINGS, paint: { 'line-color': ['case', ['get', 'picked'], '#c9a23a', ['get', 'open'], '#ffffff', NO], 'line-width': ['case', ['get', 'picked'], 4, ['get', 'open'], 2.5, 1.5] } },
  ]);
}

function badge(text: string, color: string, round: boolean, ratio: number): ImageData {
  const c = document.createElement('canvas');
  const [w, h] = [34 * ratio, 22 * ratio];
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = round ? '#c9a23a' : '#0a0f0f';
  ctx.strokeStyle = color;
  ctx.lineWidth = 2 * ratio;
  ctx.beginPath();
  ctx.roundRect(ratio, ratio, w - 2 * ratio, h - 2 * ratio, round ? 10 * ratio : 3 * ratio);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = round ? '#0a0f0f' : '#ffffff';
  ctx.font = `700 ${13 * ratio}px "Rajdhani", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + ratio / 2);
  return ctx.getImageData(0, 0, w, h);
}

const colorOf = (c: CampView) => c.state?.live?.teams.find((t) => t.id === c.state?.profile.team?.id)?.color ?? '#9a9f9f';

/** Lieux L et positions P de chaque camp affiché, cerclés à sa couleur. Un clic donne le texte reçu par l'IA. */
export function useSpotsLayer(map: MlMap | null, camps: readonly CampView[], shown: boolean): void {
  const spots = shown ? camps.flatMap((c) => [...c.places, ...c.positions].map((s) => ({ ...s, color: colorOf(c) }))) : [];
  const key = JSON.stringify(spots);
  const [data, setData] = useState<Collection>(EMPTY);
  useEffect(() => {
    const list = JSON.parse(key) as typeof spots;
    // Les positions au-dessus des lieux.
    setData({ type: 'FeatureCollection', features: list.map((s) => ({ type: 'Feature', properties: { text: `${s.ref} : ${s.text}`, icon: `spot|${s.ref}|${s.color}`, rank: s.ref.startsWith('P') ? 1 : 0 }, geometry: { type: 'Point', coordinates: s.at } })) });
  }, [key]);
  useLayers(map, SPOTS, data, [{ id: SPOTS, type: 'symbol', source: SPOTS, layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'symbol-sort-key': ['get', 'rank'] } }], (m) => {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    for (const s of JSON.parse(key) as typeof spots) {
      const icon = `spot|${s.ref}|${s.color}`;
      if (!m.hasImage(icon)) m.addImage(icon, badge(s.ref, s.color, s.ref.startsWith('P'), ratio), { pixelRatio: ratio });
    }
  });
  useEffect(() => {
    if (!map) return;
    const open = (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      new Popup({ maxWidth: '320px' }).setLngLat((f.geometry as unknown as { coordinates: LonLat }).coordinates).setText(String(f.properties.text)).addTo(map);
    };
    map.on('click', SPOTS, open);
    return () => void map.off('click', SPOTS, open);
  }, [map]);
}
