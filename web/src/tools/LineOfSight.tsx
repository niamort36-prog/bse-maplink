import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as maplibregl from 'maplibre-gl';
import { HIDDEN, lonLatToWorld, metersPerPixel, terrariumHeight, VISIBLE, viewshed, visibleShare, worldToLonLat } from '@bse/shared';
import { TERRAIN_LAYER } from '../map/basemaps';
import { whenStyleReady } from '../map/whenReady';
import type { LonLat } from '../objects/geometry';
import { Icon } from '../ui/Icon';

const SOURCE = 'line-of-sight';
const LAYER = 'line-of-sight';
const POINT = 'line-of-sight-point';
const ZOOM = 15;
const RADII = [300, 600, 1000, 1500] as const;
/** Hauteurs d'observateur proposées : debout, sur un talus, perché, mirador. */
const HEIGHTS = [1.7, 3, 6, 12] as const;

interface Result {
  canvas: HTMLCanvasElement;
  corners: [LonLat, LonLat, LonLat, LonLat];
  share: number;
}

/** Tuile de relief (terrarium) décodée en altitudes ; null si elle manque (hors ligne). */
async function loadTile(x: number, y: number): Promise<Float32Array | null> {
  const url = TERRAIN_LAYER.tiles.replace('{z}', String(ZOOM)).replace('{x}', String(x)).replace('{y}', String(y));
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const bmp = await createImageBitmap(await res.blob());
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    const px = ctx.getImageData(0, 0, 256, 256).data;
    const out = new Float32Array(256 * 256);
    for (let i = 0; i < out.length; i++) out[i] = terrariumHeight(px[i * 4]!, px[i * 4 + 1]!, px[i * 4 + 2]!);
    return out;
  } catch {
    return null;
  }
}

/** Calcule ce qui se voit depuis `at` dans un rayon donné (D86). */
async function compute(at: LonLat, radiusM: number, observerH: number, targetH: number): Promise<Result | null> {
  const [cx, cy] = lonLatToWorld(at[0], at[1], ZOOM);
  const cell = metersPerPixel(at[1], ZOOM);
  const r = Math.ceil(radiusM / cell);
  const x0 = Math.floor(cx) - r;
  const y0 = Math.floor(cy) - r;
  const size = 2 * r + 1;
  const tiles = new Map<string, Float32Array | null>();
  const jobs: Promise<void>[] = [];
  for (let tx = Math.floor(x0 / 256); tx <= Math.floor((x0 + size - 1) / 256); tx++) {
    for (let ty = Math.floor(y0 / 256); ty <= Math.floor((y0 + size - 1) / 256); ty++) {
      jobs.push(loadTile(tx, ty).then((h) => void tiles.set(`${tx}/${ty}`, h)));
    }
  }
  await Promise.all(jobs);
  if ([...tiles.values()].every((h) => !h)) return null;
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const wx = x0 + x;
      const wy = y0 + y;
      const tile = tiles.get(`${Math.floor(wx / 256)}/${Math.floor(wy / 256)}`);
      heights[y * size + x] = tile ? tile[(wy % 256) * 256 + (wx % 256)]! : 0;
    }
  }
  const v = viewshed({ width: size, height: size, heights, cell }, r, r, r, observerH, targetH);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < v.length; i++) {
    // Visible : vert léger ; caché : rouge sombre ; hors rayon : transparent.
    if (v[i] === VISIBLE) img.data.set([70, 220, 120, 80], i * 4);
    else if (v[i] === HIDDEN) img.data.set([150, 20, 30, 135], i * 4);
  }
  ctx.putImageData(img, 0, 0);
  const corner = (x: number, y: number) => worldToLonLat(x, y, ZOOM) as LonLat;
  return {
    canvas,
    corners: [corner(x0, y0), corner(x0 + size, y0), corner(x0 + size, y0 + size), corner(x0, y0 + size)],
    share: visibleShare(v),
  };
}

/**
 * Ligne de vue (D86) : depuis un point (marqueur, allié, point touché), la carte
 * montre en vert ce qui se voit et en rouge ce que le relief cache. Local à
 * l'appareil ; terrain nu, sans arbres ni bâtiments.
 */
export function LineOfSight({ map, at, name, myPosition, onClose }: { map: maplibregl.Map; at: LonLat; name: string; myPosition: LonLat | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [from, setFrom] = useState<{ at: LonLat; name: string }>({ at, name });
  const [radius, setRadius] = useState<number>(600);
  const [observerH, setObserverH] = useState<number>(1.7);
  const [result, setResult] = useState<Result | null>(null);
  const [state, setState] = useState<'busy' | 'ok' | 'error'>('busy');
  const shown = useRef<Result | null>(null);


  useEffect(() => {
    let alive = true;
    setState('busy');
    compute(from.at, radius, observerH, 1.7).then(
      (res) => {
        if (!alive) return;
        setResult(res);
        setState(res ? 'ok' : 'error');
      },
      () => alive && setState('error'),
    );
    return () => {
      alive = false;
    };
  }, [from.at, radius, observerH]);

  // Calque : l'image calculée posée sur sa zone, et le point d'observation.
  useEffect(() => {
    shown.current = result;
    const draw = () => {
      if (!whenStyleReady(map, draw)) return;
      const res = shown.current;
      if (map.getLayer(LAYER)) map.removeLayer(LAYER);
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
      if (res) {
        map.addSource(SOURCE, { type: 'canvas', canvas: res.canvas, coordinates: res.corners, animate: false });
        const before = ['zones-fill', 'map-objects-fill', 'live-members-symbols'].find((l) => map.getLayer(l));
        map.addLayer({ id: LAYER, type: 'raster', source: SOURCE, paint: { 'raster-opacity': 1, 'raster-resampling': 'nearest' } }, before);
      }
      const pt = { type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates: from.at } };
      const src = map.getSource(POINT) as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData(pt);
      else {
        map.addSource(POINT, { type: 'geojson', data: pt });
        map.addLayer({ id: POINT, type: 'circle', source: POINT, paint: { 'circle-radius': 7, 'circle-color': '#0A0F0F', 'circle-stroke-color': '#FFD24D', 'circle-stroke-width': 3 } });
      }
    };
    draw();
    map.on('style.load', draw);
    return () => {
      map.off('style.load', draw);
    };
  }, [map, result, from.at]);

  useEffect(
    () => () => {
      for (const id of [LAYER, POINT]) if (map.getLayer(id)) map.removeLayer(id);
      for (const id of [SOURCE, POINT]) if (map.getSource(id)) map.removeSource(id);
    },
    [map],
  );

  return (
    <div className="player-panel measure-panel sight-panel" role="dialog" aria-label={t('tools.sight')}>
      <div className="sight-head">
        <div className="grow">
          <strong>{t('tools.sight')}</strong>
          <div className="small sight-from">
            {from.name}
            {state === 'ok' && result && <> · <strong className="data">{t('tools.sightShare', { pct: Math.round(result.share * 100) })}</strong></>}
            {state === 'busy' && <span className="dim"> · {t('tools.sightBusy')}</span>}
          </div>
        </div>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      {state === 'error' && <p className="error small">{t('tools.sightError')}</p>}
      <div className="sight-controls">
        <label>
          <span className="dim small">{t('tools.sightRadius')}</span>
          <select value={radius} onChange={(e) => setRadius(Number(e.target.value) as typeof radius)}>
            {RADII.map((r) => (
              <option key={r} value={r}>{r} m</option>
            ))}
          </select>
        </label>
        <label>
          <span className="dim small">{t('tools.sightEye')}</span>
          <select value={observerH} onChange={(e) => setObserverH(Number(e.target.value) as typeof observerH)}>
            {HEIGHTS.map((h) => (
              <option key={h} value={h}>{String(h).replace('.', ',')} m</option>
            ))}
          </select>
        </label>
        {myPosition && (
          <button
            className="btn btn-icon"
            onClick={() => setFrom({ at: myPosition, name: t('tools.me') })}
            aria-label={t('tools.sightFromMe')}
            title={t('tools.sightFromMe')}
          >
            <Icon name="pin" />
          </button>
        )}
      </div>
      <p className="hint small sight-legend" title={t('tools.sightHint')}>
        <span className="swatch" style={{ background: 'rgb(70,220,120)' }} /> {t('tools.sightVisible')}
        <span className="swatch" style={{ background: 'rgb(150,20,30)' }} /> {t('tools.sightHiddenShort')} · {t('tools.sightHintShort')}
      </p>
    </div>
  );
}
