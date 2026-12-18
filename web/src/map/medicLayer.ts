import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import { whenStyleReady } from './whenReady';

const SOURCE = 'medic-draws';
const LAYER = 'medic-draws-icon';

export interface MedicMark {
  id: string;
  lon: number;
  lat: number;
  color: string;
  /** 1 = tout juste tirée, vers 0 en fin de durée d'affichage. */
  fade: number;
}

/** Croix médicale dans son cadre (forme de l'icône de BSE Médical), à la couleur de l'équipe. */
function medicImage(color: string): ImageData {
  const s = 40;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(10,12,12,0.85)';
  g.strokeStyle = color;
  g.lineWidth = 3;
  g.fillRect(3, 3, s - 6, s - 6);
  g.strokeRect(3, 3, s - 6, s - 6);
  g.fillStyle = color;
  g.fillRect(16, 9, 8, 22);
  g.fillRect(9, 16, 22, 8);
  return g.getImageData(0, 0, s, s);
}

/**
 * Cartes BSE Médical tirées (D103), sur le replay : une petite croix à la couleur de
 * l'équipe du joueur, à sa position du moment, qui pâlit jusqu'à la fin de sa durée.
 */
export function useMedicLayer(map: maplibregl.Map | null, marks: readonly MedicMark[]) {
  const data = useRef(marks);
  data.current = marks;
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      for (const m of data.current) {
        const id = `medic-${m.color}`;
        if (!map.hasImage(id)) map.addImage(id, medicImage(m.color), { pixelRatio: 2 });
      }
      const fc = {
        type: 'FeatureCollection' as const,
        features: data.current.map((m) => ({
          type: 'Feature' as const,
          properties: { image: `medic-${m.color}`, opacity: 0.35 + 0.65 * Math.max(0, Math.min(1, m.fade)) },
          geometry: { type: 'Point' as const, coordinates: [m.lon, m.lat] },
        })),
      };
      const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(fc);
        return;
      }
      map.addSource(SOURCE, { type: 'geojson', data: fc });
      map.addLayer({
        id: LAYER,
        type: 'symbol',
        source: SOURCE,
        // Décalée en haut à droite : le symbole du joueur, souvent au même endroit, reste lisible.
        layout: { 'icon-image': ['get', 'image'], 'icon-offset': [14, -14], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
        paint: { 'icon-opacity': ['get', 'opacity'] },
      });
    };
    map.on('style.load', redraw);
    redrawRef.current = redraw;
    redraw();
    return () => {
      redrawRef.current = () => {};
      map.off('style.load', redraw);
      if (!map.getStyle()) return;
      if (map.getLayer(LAYER)) map.removeLayer(LAYER);
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    };
  }, [map]);

  useEffect(() => {
    redrawRef.current();
  }, [map, marks]);
}

/**
 * En direct (option de l'orga, D103) : une croix sur le symbole de chaque joueur en train de
 * soigner dans BSE Médical, à la couleur de son équipe. Rien d'autre n'apparaît en direct. Pur.
 */
export function treatingMarks(
  members: ReadonlyArray<{ membershipId: string; teamId: string | null; position: { lon: number; lat: number } | null }>,
  teams: ReadonlyArray<{ id: string; color: string }>,
  treating: readonly string[],
): MedicMark[] {
  if (!treating.length) return [];
  const color = new Map(teams.map((t) => [t.id, t.color]));
  return members
    .filter((m) => m.position && treating.includes(m.membershipId))
    .map((m) => ({ id: m.membershipId, lon: m.position!.lon, lat: m.position!.lat, color: (m.teamId && color.get(m.teamId)) || '#C9A23A', fade: 1 }));
}
