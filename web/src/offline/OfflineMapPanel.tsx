import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BasemapId } from '@bse/shared';
import { BASEMAPS, getBasemap, TERRAIN_LAYER } from '../map/basemaps';
import { useSettings } from '../state/settings';
import { AVG_TILE_BYTES, countTiles, MAX_OFFLINE_TILES, type Bbox } from './tiles';
import { useOfflineTiles } from './useOfflineTiles';

const MIN_ZOOM = 10;

/** Télécharger la carte de la zone de jeu avant de partir sur le terrain (§7). */
export function OfflineMapPanel({ gameBbox, viewBbox, basemap, onClose }: { gameBbox: Bbox | null; viewBbox: Bbox | null; basemap: BasemapId; onClose: () => void }) {
  const { t } = useTranslation();
  const tiles = useOfflineTiles();
  const [maxZoom, setMaxZoom] = useState(17);
  // Emprise de la partie par défaut ; la zone affichée sert quand l'emprise est trop vaste.
  const [area, setArea] = useState<'game' | 'view'>(gameBbox ? 'game' : 'view');
  const bbox = area === 'game' ? gameBbox : viewBbox;
  const [ids, setIds] = useState<BasemapId[]>(() => (getBasemap(basemap).offline === false ? ['ign-plan'] : [basemap]));
  // Altitudes du relief 3D (D69) et en couleur (D167) : proposées d'office quand l'un est activé sur la carte.
  const [terrain, setTerrain] = useState(() => useSettings.getState().terrain3d || useSettings.getState().colorRelief);
  const layerSets = [...ids.map((id) => getBasemap(id).layers), ...(terrain ? [[TERRAIN_LAYER]] : [])];
  const count = bbox ? layerSets.flat().reduce((m, l) => m + countTiles(bbox, MIN_ZOOM, Math.min(maxZoom, l.maxzoom)), 0) : 0;
  const tooBig = count > MAX_OFFLINE_TILES;
  const running = tiles.state.kind === 'running';

  const start = async () => {
    if (!bbox) return;
    for (const layers of layerSets) await tiles.download(layers, bbox, MIN_ZOOM, maxZoom);
  };

  return (
    <div className="player-panel offline-panel" role="dialog" aria-label={t('offline.title')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{t('offline.title')}</h2>
        <button className="btn btn-icon" aria-label={t('common.close')} onClick={onClose}>✕</button>
      </div>
      {!tiles.supported ? (
        <p className="error">{t('offline.unsupported')}</p>
      ) : (
        <>
          <p className="hint">{t('offline.hint')}</p>
          <div className="field-row" role="radiogroup" aria-label={t('offline.area')}>
            <label>
              <input type="radio" name="offline-area" disabled={running || !gameBbox} checked={area === 'game'} onChange={() => setArea('game')} /> {t('offline.areaGame')}
            </label>
            <label>
              <input type="radio" name="offline-area" disabled={running} checked={area === 'view'} onChange={() => setArea('view')} /> {t('offline.areaView')}
            </label>
          </div>
          <div className="field-row">
            {BASEMAPS.filter((b) => b.offline !== false).map((b) => (
              <label key={b.id}>
                <input type="checkbox" disabled={running} checked={ids.includes(b.id)} onChange={() => setIds((l) => (l.includes(b.id) ? l.filter((x) => x !== b.id) : [...l, b.id]))} /> {t(b.labelKey)}
              </label>
            ))}
            <label>
              <input type="checkbox" disabled={running} checked={terrain} onChange={() => setTerrain((v) => !v)} /> {t('offline.terrain')}
            </label>
          </div>
          <label className="field-row">
            {t('offline.detail')}
            <select value={maxZoom} disabled={running} onChange={(e) => setMaxZoom(Number(e.target.value))}>
              {[15, 16, 17, 18].map((z) => <option key={z} value={z}>{t(`offline.zoom.${z}`)}</option>)}
            </select>
          </label>
          <p className="data">
            {t('offline.estimate', { count, mb: Math.max(1, Math.round((count * AVG_TILE_BYTES) / 1e6)) })}
          </p>
          {tooBig && <p className="error">{t('offline.tooBig', { max: MAX_OFFLINE_TILES })}</p>}
          {tiles.state.kind === 'running' && (
            <>
              <progress max={tiles.state.total} value={tiles.state.done} style={{ width: '100%' }} />
              <p className="data">{tiles.state.done} / {tiles.state.total}</p>
            </>
          )}
          {tiles.state.kind === 'done' && (
            <p role="status">{tiles.state.failed ? t('offline.doneFailed', { failed: tiles.state.failed }) : t('offline.done')}</p>
          )}
          <p className="dim">{t('offline.stored', { count: tiles.stored ?? 0 })}</p>
          <div className="field-row">
            {running ? (
              <button className="btn" onClick={tiles.cancel}>{t('common.cancel')}</button>
            ) : (
              <button className="btn btn-primary" disabled={!bbox || tooBig || count === 0 || layerSets.length === 0} onClick={() => void start()}>{t('offline.download')}</button>
            )}
            <button className="btn" disabled={running || !tiles.stored} onClick={() => void tiles.clear()}>{t('offline.clear')}</button>
          </div>
        </>
      )}
    </div>
  );
}
