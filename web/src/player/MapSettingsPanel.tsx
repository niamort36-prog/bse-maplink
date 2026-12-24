import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isNative } from '../platform/native';
import { AboutLines, ApiUrlField, GuideButton, LanguageField, SettingsGroup, SettingsGroups } from '../app/settingsFields';

/**
 * Réglages de la carte (D74), en menus déroulants (D137) : unités, carte et marqueurs, bandeau du
 * téléphone couché, écran et batterie, puis langue, guide et serveur. Locaux à l'appareil, appliqués partout.
 */
export function MapSettingsPanel({ position, onClose }: { position: [number, number] | null; onClose: () => void }) {
  const { t } = useTranslation();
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

      {canFullscreen && (
        <button className="btn" aria-pressed={isFullscreen} onClick={toggleFullscreen} style={{ width: '100%', marginBottom: '0.5rem' }}>
          {t('map.fullscreen')}
        </button>
      )}

      <SettingsGroups prefix="ms-" position={position} />

      <SettingsGroup title={t('mapSettings.more')}>
        <LanguageField id="ms-lang" />
        <GuideButton className="btn" />
        <ApiUrlField id="ms-api" />
        <AboutLines />
      </SettingsGroup>
    </div>
  );
}
