import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as maplibregl from 'maplibre-gl';
import {
  FULL_CROP,
  OVERLAYS_PER_GAME,
  initialPlacement,
  overlayCorners,
  recrop,
  rotationFrom,
  rotationHandle,
  widthFrom,
  type LonLat,
  type MapOverlay,
  type OverlayCrop,
  type UpdateOverlay,
} from '@bse/shared';
import { Icon } from '../ui/Icon';
import { whenStyleReady } from '../map/whenReady';
import { overlayImage, prepareOverlay, rememberOverlayImage } from './images';
import type { useOverlays } from './useOverlays';

type Overlays = ReturnType<typeof useOverlays>;
type Team = { id: string; name: string };

const EDIT_SOURCE = 'overlay-edit';
const EDIT_LAYER = 'overlay-edit-line';

/** Largeur visible de la carte, en mètres (placement de départ d'une image). */
function viewWidthM(map: maplibregl.Map): number {
  const b = map.getBounds();
  const lat = map.getCenter().lat;
  return Math.abs(b.getEast() - b.getWest()) * 111_320 * Math.cos((lat * Math.PI) / 180);
}

/**
 * Poignées d'édition sur la carte (D100) : le centre déplace, les coins redimensionnent
 * (proportions gardées), la poignée ronde tourne. Le réglage s'affiche pendant le geste
 * et part au serveur au lâcher.
 */
function useOverlayHandles(map: maplibregl.Map | null, overlay: MapOverlay | null, ov: Overlays, onError: (e: unknown) => void) {
  const current = useRef(overlay);
  current.current = overlay;
  const markers = useRef<{ center: maplibregl.Marker; corners: maplibregl.Marker[]; rotate: maplibregl.Marker } | null>(null);
  const dragging = useRef<string | null>(null);
  const id = overlay?.id ?? null;

  // Contour en pointillé de l'image en cours.
  useEffect(() => {
    if (!map) return;
    const draw = () => {
      if (!whenStyleReady(map, draw)) return;
      const o = current.current;
      const ring = o ? [...overlayCorners(o), overlayCorners(o)[0]] : [];
      const data = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: ring } } as maplibregl.GeoJSONSourceSpecification['data'];
      const src = map.getSource(EDIT_SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData(data);
      else {
        map.addSource(EDIT_SOURCE, { type: 'geojson', data });
        map.addLayer({ id: EDIT_LAYER, type: 'line', source: EDIT_SOURCE, paint: { 'line-color': '#FFD24D', 'line-width': 2, 'line-dasharray': [2, 2] } });
      }
    };
    draw();
    map.on('style.load', draw);
    return () => {
      map.off('style.load', draw);
      try {
        if (map.getLayer(EDIT_LAYER)) map.removeLayer(EDIT_LAYER);
        if (map.getSource(EDIT_SOURCE)) map.removeSource(EDIT_SOURCE);
      } catch {
        // Carte détruite.
      }
    };
  }, [map, overlay]);

  // Création des poignées pour l'image choisie.
  useEffect(() => {
    if (!map || !id) return;
    const handle = (cls: string, label: string) => {
      const el = document.createElement('div');
      el.className = `overlay-handle ${cls}`;
      el.title = label;
      return new maplibregl.Marker({ element: el, draggable: true });
    };
    const center = handle('overlay-handle-move', 'Déplacer');
    const corners = [0, 1, 2, 3].map(() => handle('overlay-handle-corner', 'Redimensionner'));
    const rotate = handle('overlay-handle-rotate', 'Tourner');
    const commit = (patch: UpdateOverlay) => {
      dragging.current = null;
      const o = current.current;
      if (o) void ov.update(o.id, patch).catch(onError);
    };
    const bind = (m: maplibregl.Marker, name: string, patchOf: (o: MapOverlay, p: LonLat) => UpdateOverlay) => {
      m.on('dragstart', () => (dragging.current = name));
      m.on('drag', () => {
        const o = current.current;
        if (o) ov.preview(o.id, patchOf(o, m.getLngLat().toArray() as LonLat) as Partial<MapOverlay>);
      });
      m.on('dragend', () => {
        const o = current.current;
        if (o) commit(patchOf(o, m.getLngLat().toArray() as LonLat));
      });
    };
    bind(center, 'center', (_o, p) => ({ center: p }));
    corners.forEach((m, i) => bind(m, `corner${i}`, (o, p) => ({ widthM: widthFrom(o, p) })));
    bind(rotate, 'rotate', (o, p) => ({ rotation: rotationFrom(o, p) }));
    const o = current.current!;
    center.setLngLat(o.center).addTo(map);
    overlayCorners(o).forEach((c, i) => corners[i]!.setLngLat(c).addTo(map));
    rotate.setLngLat(rotationHandle(o)).addTo(map);
    markers.current = { center, corners, rotate };
    return () => {
      center.remove();
      corners.forEach((m) => m.remove());
      rotate.remove();
      markers.current = null;
    };
    // Les poignées suivent l'image par l'effet suivant ; on ne les recrée qu'en changeant d'image.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, id]);

  // Les poignées suivent l'image (sauf celle qu'on tient).
  useEffect(() => {
    const m = markers.current;
    if (!m || !overlay) return;
    if (dragging.current !== 'center') m.center.setLngLat(overlay.center);
    overlayCorners(overlay).forEach((c, i) => dragging.current !== `corner${i}` && m.corners[i]!.setLngLat(c));
    if (dragging.current !== 'rotate') m.rotate.setLngLat(rotationHandle(overlay));
  }, [overlay]);
}

/** Recadrage : un cadre à poignées sur l'image entière ; la partie gardée reste en place sur le terrain. */
function CropDialog({ gameId, overlay, onClose, onApply }: { gameId: string; overlay: MapOverlay; onClose: () => void; onApply: (crop: OverlayCrop) => void }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [crop, setCrop] = useState<OverlayCrop>(overlay.crop);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: string; x: number; y: number; start: OverlayCrop } | null>(null);

  useEffect(() => {
    let made: string | null = null;
    void overlayImage(gameId, overlay.id, 'orga').then((b) => {
      if (b) setUrl((made = URL.createObjectURL(b)));
    });
    return () => {
      if (made) URL.revokeObjectURL(made);
    };
  }, [gameId, overlay.id]);

  const MIN = 0.02;
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    const r = box.current?.getBoundingClientRect();
    if (!d || !r) return;
    const dx = (e.clientX - d.x) / r.width;
    const dy = (e.clientY - d.y) / r.height;
    const s = d.start;
    let { x, y, w, h } = s;
    if (d.mode === 'move') {
      x = Math.min(1 - w, Math.max(0, s.x + dx));
      y = Math.min(1 - h, Math.max(0, s.y + dy));
    } else {
      if (d.mode.includes('w')) {
        x = Math.min(s.x + s.w - MIN, Math.max(0, s.x + dx));
        w = s.x + s.w - x;
      }
      if (d.mode.includes('e')) w = Math.min(1 - s.x, Math.max(MIN, s.w + dx));
      if (d.mode.includes('n')) {
        y = Math.min(s.y + s.h - MIN, Math.max(0, s.y + dy));
        h = s.y + s.h - y;
      }
      if (d.mode.includes('s')) h = Math.min(1 - s.y, Math.max(MIN, s.h + dy));
    }
    setCrop({ x, y, w, h });
  };
  const start = (mode: string) => (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, x: e.clientX, y: e.clientY, start: crop };
  };
  const end = () => (drag.current = null);
  const pct = (v: number) => `${(v * 100).toFixed(2)}%`;

  return (
    <div className="photo-viewer overlay-crop" role="dialog" aria-modal aria-label={t('overlays.crop')}>
      <div className="photo-viewer-bar">
        <div className="photo-viewer-title">
          <strong>{t('overlays.crop')}</strong>
          <span className="dim">{t('overlays.cropHint')}</span>
        </div>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      <div className="overlay-crop-stage">
        {url ? (
          <div className="overlay-crop-box" ref={box} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
            <img src={url} alt={overlay.name} draggable={false} />
            <div className="overlay-crop-rect" style={{ left: pct(crop.x), top: pct(crop.y), width: pct(crop.w), height: pct(crop.h) }} onPointerDown={start('move')}>
              {['nw', 'ne', 'se', 'sw', 'n', 'e', 's', 'w'].map((m) => (
                <span key={m} className={`overlay-crop-grip grip-${m}`} onPointerDown={start(m)} />
              ))}
            </div>
          </div>
        ) : (
          <span className="hint">{t('common.loading')}</span>
        )}
      </div>
      <div className="row-actions" style={{ justifyContent: 'center' }}>
        <button className="btn" onClick={() => setCrop(FULL_CROP)}>{t('overlays.cropAll')}</button>
        <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn btn-primary" onClick={() => onApply(crop)}>{t('overlays.cropApply')}</button>
      </div>
    </div>
  );
}

/** Retarde l'envoi d'un réglage continu (curseur) : affiché tout de suite, envoyé au repos. */
function useDebounced(fn: (id: string, patch: UpdateOverlay) => void, ms = 400) {
  const timer = useRef<number | null>(null);
  const last = useRef<{ id: string; patch: UpdateOverlay } | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
      if (last.current) fn(last.current.id, last.current.patch);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  return (id: string, patch: UpdateOverlay) => {
    last.current = { id, patch: { ...(last.current?.id === id ? last.current.patch : {}), ...patch } };
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const l = last.current;
      last.current = null;
      if (l) fn(l.id, l.patch);
    }, ms);
  };
}

/**
 * Images superposées (D100), console de l'orga : importer un plan, une vue aérienne ou
 * un croquis, le caler sur la carte (poignées), le recadrer, régler son opacité et qui le voit.
 */
export function OverlaysPanel({
  map,
  gameId,
  ov,
  teams,
  readOnly,
  onError,
}: {
  map: maplibregl.Map | null;
  gameId: string;
  ov: Overlays;
  teams: readonly Team[];
  readOnly: boolean;
  onError: (e: unknown) => void;
}) {
  const { t } = useTranslation();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cropping, setCropping] = useState(false);
  const selected = ov.overlays.find((o) => o.id === selectedId) ?? null;
  const send = useDebounced((id, patch) => void ov.update(id, patch).catch(onError));
  useOverlayHandles(readOnly ? null : map, selected, ov, onError);

  const live = (patch: Partial<MapOverlay>) => {
    if (!selected) return;
    ov.preview(selected.id, patch);
    send(selected.id, patch as UpdateOverlay);
  };
  const set = (patch: UpdateOverlay) => selected && void ov.update(selected.id, patch).catch(onError);

  const importFile = async (file: File) => {
    if (!map) return;
    setBusy(true);
    try {
      const img = await prepareOverlay(file);
      const id = crypto.randomUUID();
      const c = map.getCenter();
      const width = viewWidthM(map) * 0.5;
      const placement = initialPlacement([c.lng, c.lat], width);
      const name = file.name.replace(/\.[^.]+$/, '').slice(0, 80) || t('overlays.defaultName');
      rememberOverlayImage(gameId, id, img.base64, img.base64.startsWith('iVBOR') ? 'image/png' : 'image/jpeg');
      await ov.create({ id, name, image: img.base64, imageWidth: img.width, imageHeight: img.height, placement, visibility: 'all', teamId: null });
      setSelectedId(id);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  const fit = (o: MapOverlay) => {
    if (!map) return;
    const b = new maplibregl.LngLatBounds();
    overlayCorners(o).forEach((c) => b.extend(c));
    map.fitBounds(b, { padding: 60, maxZoom: 19, duration: 400 });
  };

  /** Monter (+1) ou descendre (−1) dans la pile : la liste est renumérotée 0, 1, 2… */
  const move = async (o: MapOverlay, dir: -1 | 1) => {
    const list = [...ov.overlays];
    const i = list.findIndex((x) => x.id === o.id);
    const k = i + dir;
    if (k < 0 || k >= list.length) return;
    [list[i], list[k]] = [list[k]!, list[i]!];
    try {
      await Promise.all(list.map((x, n) => (x.order !== n ? ov.update(x.id, { order: n }) : null)));
    } catch (e) {
      onError(e);
    }
  };

  const visLabel = (o: MapOverlay) =>
    o.visibility === 'all' ? t('overlays.visAll') : o.visibility === 'orga' ? t('overlays.visOrga') : (teams.find((x) => x.id === o.teamId)?.name ?? t('overlays.visTeam'));

  return (
    <div className="stack overlays-panel" style={{ gap: '0.6rem' }}>
      <p className="hint" style={{ margin: 0 }}>{t('overlays.intro')}</p>
      {!readOnly && (
        <label className={`btn btn-primary${busy || ov.overlays.length >= OVERLAYS_PER_GAME ? ' disabled' : ''}`} style={{ alignSelf: 'flex-start' }}>
          <Icon name="image" /> {busy ? t('overlays.importing') : t('overlays.import')}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            disabled={busy || ov.overlays.length >= OVERLAYS_PER_GAME}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void importFile(f);
            }}
          />
        </label>
      )}
      {ov.overlays.length === 0 && <p className="dim" style={{ margin: 0 }}>{t('overlays.none')}</p>}
      <ul className="overlay-list">
        {[...ov.overlays].reverse().map((o) => (
          <li key={o.id} className={o.id === selectedId ? 'active' : ''}>
            <button className="btn overlay-list-name" onClick={() => setSelectedId(o.id === selectedId ? null : o.id)} aria-pressed={o.id === selectedId}>
              <span className="overlay-list-title">{o.name}</span>
              <span className="dim overlay-list-sub">{visLabel(o)} · {Math.round(o.opacity * 100)} %</span>
            </button>
            <button className="btn btn-icon" title={t('overlays.show')} aria-label={t('overlays.show')} onClick={() => fit(o)}>
              <Icon name="eye" />
            </button>
            {!readOnly && (
              <>
                <button className="btn btn-icon" title={t('overlays.up')} aria-label={t('overlays.up')} onClick={() => void move(o, 1)}>▲</button>
                <button className="btn btn-icon" title={t('overlays.down')} aria-label={t('overlays.down')} onClick={() => void move(o, -1)}>▼</button>
              </>
            )}
          </li>
        ))}
      </ul>

      {selected && (
        <fieldset className="panel stack overlay-editor" disabled={readOnly} style={{ gap: '0.5rem' }}>
          <legend>{selected.name}</legend>
          <p className="hint" style={{ margin: 0 }}>{t('overlays.handlesHint')}</p>
          <label className="field-row">
            {t('overlays.name')}{' '}
            <input key={selected.id + selected.name} defaultValue={selected.name} maxLength={80} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== selected.name && set({ name: e.target.value.trim() })} />
          </label>
          <label className="field-row">
            {t('overlays.visibility')}{' '}
            <select
              value={selected.visibility === 'team' ? `team:${selected.teamId}` : selected.visibility}
              onChange={(e) => {
                const v = e.target.value;
                set(v.startsWith('team:') ? { visibility: 'team', teamId: v.slice(5) } : { visibility: v as 'all' | 'orga', teamId: null });
              }}
            >
              <option value="all">{t('overlays.visAll')}</option>
              {teams.map((x) => (
                <option key={x.id} value={`team:${x.id}`}>{t('overlays.visTeamNamed', { name: x.name })}</option>
              ))}
              <option value="orga">{t('overlays.visOrga')}</option>
            </select>
          </label>
          <label className="field-row">
            {t('overlays.opacity')}{' '}
            <input type="range" min={0} max={100} step={5} value={Math.round(selected.opacity * 100)} onChange={(e) => live({ opacity: Number(e.target.value) / 100 })} />
            <span className="data">{Math.round(selected.opacity * 100)} %</span>
          </label>
          <label className="field-row">
            {t('overlays.rotation')}{' '}
            <input type="range" min={-180} max={180} step={0.5} value={selected.rotation > 180 ? selected.rotation - 360 : selected.rotation < -180 ? selected.rotation + 360 : selected.rotation} onChange={(e) => live({ rotation: Number(e.target.value) })} />
            <input
              key={`r${selected.rotation}`}
              type="number"
              step={0.5}
              min={-360}
              max={360}
              defaultValue={selected.rotation}
              style={{ width: '5rem' }}
              aria-label={t('overlays.rotation')}
              onBlur={(e) => {
                const v = Number(e.target.value.replace(',', '.'));
                if (Number.isFinite(v) && v !== selected.rotation) set({ rotation: Math.max(-360, Math.min(360, v)) });
              }}
            />
            <span className="dim">°</span>
          </label>
          <label className="field-row">
            {t('overlays.width')}{' '}
            <input
              key={`w${selected.widthM}`}
              type="number"
              min={1}
              max={50000}
              step={1}
              defaultValue={Math.round(selected.widthM)}
              style={{ width: '6rem' }}
              onBlur={(e) => {
                const v = Number(e.target.value.replace(',', '.'));
                if (Number.isFinite(v) && v >= 1 && Math.round(v) !== Math.round(selected.widthM)) set({ widthM: Math.min(50000, v) });
              }}
            />
            <span className="dim">m</span>
          </label>
          <div className="row-actions">
            <button type="button" className="btn" onClick={() => setCropping(true)}>{t('overlays.cropButton')}</button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                if (!map) return;
                const c = map.getCenter();
                set({ center: [c.lng, c.lat] });
              }}
            >
              {t('overlays.toView')}
            </button>
            <button type="button" className="btn" onClick={() => set({ rotation: 0 })}>{t('overlays.north')}</button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                if (!window.confirm(t('overlays.confirmDelete', { name: selected.name }))) return;
                const id = selected.id;
                setSelectedId(null);
                void ov.remove(id).catch(onError);
              }}
            >
              <Icon name="trash" /> {t('overlays.delete')}
            </button>
          </div>
        </fieldset>
      )}
      {cropping && selected && (
        <CropDialog
          gameId={gameId}
          overlay={selected}
          onClose={() => setCropping(false)}
          onApply={(crop) => {
            setCropping(false);
            set(recrop(selected, crop));
          }}
        />
      )}
    </div>
  );
}
