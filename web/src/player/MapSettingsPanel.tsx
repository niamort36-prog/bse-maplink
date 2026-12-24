import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ANGLE_UNITS, DISTANCE_UNITS, formatBearing, formatDistance, type AngleUnit, type DistanceUnit } from '../objects/geometry';
import { useSettings } from '../state/settings';
import { isNative } from '../platform/native';
import { COORD_FORMATS, formatCoords, type CoordFormat } from '../tools/coords';
import { AboutLines, ApiUrlField, GuideButton, LanguageField, MapChoiceFields, PowerFields } from '../app/settingsFields';

/** Point d'exemple quand le GPS ne répond pas encore (Saint-Just-le-Martel). */
const SAMPLE: [number, number] = [1.3926, 45.8622];

/**
 * Réglages de la carte (D74) : format des coordonnées, unités de distance et
 * d'azimut, infos de jeu réduites, écran allumé et économie ; replié, le reste des
 * réglages de l'accueil (langue, guide, serveur). Locaux à l'appareil, appliqués
 * partout (bandeau GPS, mesure, suivi, boussole, roue).
 */
export function MapSettingsPanel({ position, onClose }: { position: [number, number] | null; onClose: () => void }) {
  const { t } = useTranslation();
  const settings = useSettings();
  const [lon, lat] = position ?? SAMPLE;
  // Plein écran : sur ordinateur seulement. Dans les apps, l'écran est déjà entier ; sur iPhone il
  // fait planter l'app, et sur un téléphone il n'apporte rien (souris absente = écran tactile).
  const canFullscreen =
    typeof document !== 'undefined' &&
    document.fullscreenEnabled === true &&
    !isNative &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: fine)').matches;
  const [isFullscreen, setIsFullscreen] = useState(() => !!document.fullscreenElement);
  useEffect(() => {
    const on = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  return (
    <div className="player-panel" role="dialog" aria-label={t('mapSettings.title')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{t('mapSettings.title')}</h2>
        <button className="btn btn-icon" aria-label={t('common.close')} onClick={onClose}>✕</button>
      </div>

      <div className="field">
        <label htmlFor="ms-coords">{t('tools.coords')}</label>
        <select id="ms-coords" value={settings.coordFormat} onChange={(e) => settings.set({ coordFormat: e.target.value as CoordFormat })}>
          {COORD_FORMATS.map((f) => (
            <option key={f} value={f}>{t(`tools.formats.${f}`)}</option>
          ))}
        </select>
        <span className="hint data">{formatCoords(lon, lat, settings.coordFormat)}</span>
      </div>

      <div className="field">
        <label htmlFor="ms-distance">{t('mapSettings.distance')}</label>
        <select id="ms-distance" value={settings.distanceUnit} onChange={(e) => settings.set({ distanceUnit: e.target.value as DistanceUnit })}>
          {DISTANCE_UNITS.map((u) => (
            <option key={u} value={u}>{t(`mapSettings.distanceUnits.${u}`)}</option>
          ))}
        </select>
        <span className="hint data">{formatDistance(100, settings.distanceUnit)} · {formatDistance(3200, settings.distanceUnit)}</span>
      </div>

      <div className="field">
        <label htmlFor="ms-angle">{t('mapSettings.angle')}</label>
        <select id="ms-angle" value={settings.angleUnit} onChange={(e) => settings.set({ angleUnit: e.target.value as AngleUnit })}>
          {ANGLE_UNITS.map((u) => (
            <option key={u} value={u}>{t(`mapSettings.angleUnits.${u}`)}</option>
          ))}
        </select>
        <span className="hint data">{formatBearing(316, settings.angleUnit)}</span>
      </div>

      <MapChoiceFields prefix="ms-" />

      <div className="field">
        <label htmlFor="ms-compact">{t('mapSettings.compactGameInfo')}</label>
        <button id="ms-compact" className="btn" aria-pressed={settings.compactGameInfo} onClick={() => settings.set({ compactGameInfo: !settings.compactGameInfo })}>
          {settings.compactGameInfo ? 'ON' : 'OFF'}
        </button>
        <span className="hint">{t('mapSettings.compactGameInfoHint')}</span>
      </div>

      <PowerFields prefix="ms-" />

      {canFullscreen && (
        <button className="btn" aria-pressed={isFullscreen} onClick={toggleFullscreen} style={{ width: '100%' }}>
          {t('map.fullscreen')}
        </button>
      )}

      {/* Réglages de l'accueil, aussi ici pour ne pas quitter la partie (repliés : rarement touchés). */}
      <details className="fold">
        <summary>{t('mapSettings.more')}</summary>
        <LanguageField id="ms-lang" />
        <GuideButton className="btn" />
        <ApiUrlField id="ms-api" />
        <AboutLines />
      </details>
    </div>
  );
}
