import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { OVERLAYS_PER_GAME, initialPlacement } from '@bse/shared';
import { api } from '../api/client';
import { prepareOverlay, rememberOverlayImage } from '../overlays/images';
import { buildImport, countByKind, overlayPlacementOf, type ImportVisibility } from './kml';
import { kmzPath, loadMapFile, type LoadedMapFile } from './kmz';

type Team = { id: string; name: string };
const CHUNK = 500;
const ZONE_CHUNK = 200;

/**
 * Import d'un KMZ / KML (D101), console de l'orga : aperçu par dossier, choix de ce
 * qui devient marqueur, dessin, zone ou image superposée, et de qui le voit.
 */
export function MapImportPanel({ gameId, teams, onDone }: { gameId: string; teams: readonly Team[]; onDone?: () => void }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<(LoadedMapFile & { fileName: string }) | null>(null);
  const [folders, setFolders] = useState<Set<string>>(new Set());
  const [points, setPoints] = useState(true);
  const [images, setImages] = useState(true);
  const [polygonsAs, setPolygonsAs] = useState<'zones' | 'drawings'>('drawings');
  const [linesAs, setLinesAs] = useState<'zones' | 'drawings'>('drawings');
  const [vis, setVis] = useState('all');
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const counts = useMemo(() => (file ? countByKind(file.data, folders) : null), [file, folders]);
  const remote = file ? file.data.overlays.filter((o) => !file.images.has(kmzPath(o.href))).length : 0;

  const open = async (f: File) => {
    setError(null);
    setResult(null);
    try {
      const loaded = await loadMapFile(f);
      setFile({ ...loaded, fileName: f.name });
      setFolders(new Set(loaded.data.folders));
    } catch (e) {
      setFile(null);
      setError(t((e as Error).message === 'KMZ_NO_KML' ? 'mapImport.noKml' : 'mapImport.invalid'));
    }
  };

  const visibility = (): ImportVisibility => (vis === 'all' ? { mode: 'all' } : vis === 'orga' ? { mode: 'orga' } : { mode: 'team', teamId: vis.slice(5) });

  const run = async () => {
    if (!file) return;
    setError(null);
    setResult(null);
    const v = visibility();
    const out = buildImport(file.data, { folders, polygonsAs, linesAs, points, images, visibility: v }, () => crypto.randomUUID());
    let objects = 0;
    let zones = 0;
    let pictures = 0;
    let skipped = file.data.skipped;
    try {
      for (let i = 0; i < out.objects.length; i += CHUNK) {
        setBusy(t('mapImport.sendingObjects', { done: i, total: out.objects.length }));
        const r = await api<{ created: number; skipped: number }>(`/games/${gameId}/objects/import`, { method: 'POST', body: { objects: out.objects.slice(i, i + CHUNK) } });
        objects += r.created;
        skipped += r.skipped;
      }
      const zoneQuery = v.mode === 'all' ? 'visibility=all' : v.mode === 'orga' ? 'visibility=orga' : `visibility=teams&teamIds=${encodeURIComponent(v.teamId)}`;
      for (let i = 0; i < out.zones.features.length; i += ZONE_CHUNK) {
        setBusy(t('mapImport.sendingZones'));
        const r = await api<{ created: number; skipped: number }>(`/games/${gameId}/zones/import?${zoneQuery}`, {
          method: 'POST',
          body: { type: 'FeatureCollection', features: out.zones.features.slice(i, i + ZONE_CHUNK) },
        });
        zones += r.created;
        skipped += r.skipped;
      }
      const existing = (await api<{ overlays: unknown[] }>(`/games/${gameId}/overlays`)).overlays.length;
      for (const [k, o] of out.images.entries()) {
        const blob = file.images.get(kmzPath(o.href));
        if (!blob || existing + pictures >= OVERLAYS_PER_GAME) {
          skipped++;
          continue;
        }
        setBusy(t('mapImport.sendingImages', { done: k + 1, total: out.images.length }));
        try {
          const img = await prepareOverlay(new File([blob], o.name, { type: blob.type }));
          const id = crypto.randomUUID();
          const p = overlayPlacementOf(o);
          rememberOverlayImage(gameId, id, img.base64, img.base64.startsWith('iVBOR') ? 'image/png' : 'image/jpeg');
          await api(`/games/${gameId}/overlays`, {
            method: 'POST',
            body: {
              id,
              name: o.name.slice(0, 80) || 'Image',
              image: img.base64,
              imageWidth: img.width,
              imageHeight: img.height,
              placement: { ...initialPlacement(p.center, p.widthM), rotation: p.rotation, opacity: o.opacity },
              visibility: v.mode,
              teamId: v.mode === 'team' ? v.teamId : null,
            },
          });
          pictures++;
        } catch {
          skipped++;
        }
      }
      setResult(t('mapImport.done', { objects, zones, images: pictures, skipped }));
      onDone?.();
    } catch (e) {
      setError((e as Error).message);
      setResult(t('mapImport.partial', { objects, zones, images: pictures }));
    } finally {
      setBusy(null);
    }
  };

  const toggle = (f: string) =>
    setFolders((s) => {
      const n = new Set(s);
      if (n.has(f)) n.delete(f);
      else n.add(f);
      return n;
    });
  const total = counts ? (points ? counts.points : 0) + counts.lines + counts.polygons + (images ? counts.images : 0) : 0;

  return (
    <section className="panel stack map-import" style={{ gap: '0.6rem' }}>
      <h2>{t('mapImport.title')}</h2>
      <p className="hint" style={{ margin: 0 }}>{t('mapImport.hint')}</p>
      <input
        ref={input}
        type="file"
        accept=".kmz,.kml,application/vnd.google-earth.kmz,application/vnd.google-earth.kml+xml"
        disabled={!!busy}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void open(f);
        }}
      />
      {error && <p className="error" role="alert">{error}</p>}
      {file && counts && (
        <>
          <p style={{ margin: 0 }}>
            <strong>{file.data.name || file.fileName}</strong>{' '}
            <span className="dim">{t('mapImport.found', { points: counts.points, lines: counts.lines, polygons: counts.polygons, images: counts.images })}</span>
          </p>
          {file.data.folders.length > 1 && (
            <fieldset className="field">
              <legend>{t('mapImport.folders')}</legend>
              {file.data.folders.map((f) => {
                const n = file.data.placemarks.filter((p) => p.folder === f).length + file.data.overlays.filter((o) => o.folder === f).length;
                return (
                  <label key={f} className="check">
                    <input type="checkbox" checked={folders.has(f)} onChange={() => toggle(f)} /> {f || t('mapImport.root')} <span className="dim">({n})</span>
                  </label>
                );
              })}
            </fieldset>
          )}
          <label className="check">
            <input type="checkbox" checked={points} onChange={(e) => setPoints(e.target.checked)} /> {t('mapImport.points')}
          </label>
          <label className="field-row">
            {t('mapImport.polygonsAs')}{' '}
            <select value={polygonsAs} onChange={(e) => setPolygonsAs(e.target.value as 'zones' | 'drawings')}>
              <option value="drawings">{t('mapImport.asDrawings')}</option>
              <option value="zones">{t('mapImport.asZones')}</option>
            </select>
          </label>
          <label className="field-row">
            {t('mapImport.linesAs')}{' '}
            <select value={linesAs} onChange={(e) => setLinesAs(e.target.value as 'zones' | 'drawings')}>
              <option value="drawings">{t('mapImport.asDrawings')}</option>
              <option value="zones">{t('mapImport.asZones')}</option>
            </select>
          </label>
          {counts.images > 0 && (
            <label className="check">
              <input type="checkbox" checked={images} onChange={(e) => setImages(e.target.checked)} /> {t('mapImport.images')}
              {remote > 0 && <span className="dim"> · {t('mapImport.remote', { count: remote })}</span>}
            </label>
          )}
          <label className="field-row">
            {t('mapImport.visibility')}{' '}
            <select value={vis} onChange={(e) => setVis(e.target.value)}>
              <option value="all">{t('overlays.visAll')}</option>
              {teams.map((x) => (
                <option key={x.id} value={`team:${x.id}`}>{t('overlays.visTeamNamed', { name: x.name })}</option>
              ))}
              <option value="orga">{t('overlays.visOrga')}</option>
            </select>
          </label>
          <div className="row-actions">
            <button className="btn btn-primary" disabled={!!busy || total === 0} onClick={() => void run()}>
              {busy ?? t('mapImport.run', { count: total })}
            </button>
            <button className="btn" disabled={!!busy} onClick={() => setFile(null)}>{t('common.cancel')}</button>
          </div>
        </>
      )}
      {result && <p className="notice" role="status">{result}</p>}
    </section>
  );
}
