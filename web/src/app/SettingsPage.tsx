import { useTranslation } from 'react-i18next';
import type { MouseEvent } from 'react';
import { Link } from 'react-router';
import { LANGUAGES, type Language } from '../i18n';
import { COORD_FORMATS, type CoordFormat } from '../tools/coords';
import { useSettings } from '../state/settings';
import { ANGLE_UNITS, DISTANCE_UNITS, type AngleUnit, type DistanceUnit } from '../objects/geometry';
import { wakeLockSupported } from '../platform/wakeLock';
import { APP_VERSION } from '../platform/appUpdate';
import { isNative } from '../platform/native';
import { saveFile } from '../platform/files';

/** Guide PDF des fonctionnalités (D82), servi avec l'app : docs/guide, `npm run guide`. */
const GUIDE_URL = `${import.meta.env.BASE_URL}guide/BSE-MapLink-guide.pdf`;
const GUIDE_FILE = 'BSE-MapLink-guide.pdf';

/** Ouvre le guide : nouvel onglet dans le navigateur ; dans l'app, menu de partage (ouvrir avec un lecteur PDF). */
async function openGuide(e: MouseEvent<HTMLAnchorElement>) {
  if (!isNative) return;
  e.preventDefault();
  const res = await fetch(GUIDE_URL);
  if (res.ok) await saveFile(await res.blob(), GUIDE_FILE);
}

export function SettingsPage() {
  const { t, i18n } = useTranslation();
  const settings = useSettings();
  return (
    <main className="page">
      <div className="topbar">
        <h1>{t('settings.title')}</h1>
        <Link className="btn" to="/">{t('common.back')}</Link>
      </div>
      <div className="panel guide-panel" style={{ marginBottom: '1rem' }}>
        <h2>{t('settings.guide')}</h2>
        <p className="hint">{t('settings.guideHint')}</p>
        <a className="btn btn-primary" href={GUIDE_URL} target="_blank" rel="noopener noreferrer" onClick={(e) => void openGuide(e)}>
          {t('settings.guideOpen')}
        </a>
      </div>
      <div className="panel">
        <div className="field">
          <label htmlFor="lang">{t('settings.language')}</label>
          <select
            id="lang"
            value={settings.language}
            onChange={(e) => {
              const language = e.target.value as Language;
              settings.set({ language });
              void i18n.changeLanguage(language);
            }}
          >
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>{l === 'fr' ? 'Français' : 'English'}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="keepAwake">{t('settings.keepAwake')}</label>
          <button
            id="keepAwake"
            className="btn"
            aria-pressed={settings.keepAwake}
            disabled={!wakeLockSupported}
            onClick={() => settings.set({ keepAwake: !settings.keepAwake })}
          >
            {settings.keepAwake ? 'ON' : 'OFF'}
          </button>
          <span className="hint">{wakeLockSupported ? t('settings.keepAwakeHint') : t('settings.keepAwakeUnsupported')}</span>
        </div>
        <div className="field">
          <label htmlFor="economy">{t('live.economy')}</label>
          <button id="economy" className="btn" aria-pressed={settings.economy} onClick={() => settings.set({ economy: !settings.economy })}>
            {settings.economy ? 'ON' : 'OFF'}
          </button>
          <span className="hint">{t('live.economyHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="economyAuto">{t('live.economyAutoLabel')}</label>
          <button id="economyAuto" className="btn" aria-pressed={settings.economyAuto} onClick={() => settings.set({ economyAuto: !settings.economyAuto })}>
            {settings.economyAuto ? 'ON' : 'OFF'}
          </button>
          <span className="hint">{t('live.economyAutoHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="coords">{t('tools.coords')}</label>
          <select id="coords" value={settings.coordFormat} onChange={(e) => settings.set({ coordFormat: e.target.value as CoordFormat })}>
            {COORD_FORMATS.map((f) => (
              <option key={f} value={f}>{t(`tools.formats.${f}`)}</option>
            ))}
          </select>
          <span className="hint">{t('tools.coordsHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="distanceUnit">{t('mapSettings.distance')}</label>
          <select id="distanceUnit" value={settings.distanceUnit} onChange={(e) => settings.set({ distanceUnit: e.target.value as DistanceUnit })}>
            {DISTANCE_UNITS.map((u) => (
              <option key={u} value={u}>{t(`mapSettings.distanceUnits.${u}`)}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="angleUnit">{t('mapSettings.angle')}</label>
          <select id="angleUnit" value={settings.angleUnit} onChange={(e) => settings.set({ angleUnit: e.target.value as AngleUnit })}>
            {ANGLE_UNITS.map((u) => (
              <option key={u} value={u}>{t(`mapSettings.angleUnits.${u}`)}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="api">{t('settings.apiUrl')}</label>
          <input
            id="api"
            className="data"
            inputMode="url"
            placeholder={import.meta.env.VITE_API_URL || 'http://localhost:3000'}
            value={settings.apiUrl}
            onChange={(e) => settings.set({ apiUrl: e.target.value })}
          />
          <span className="hint">{t('settings.apiUrlHint')}</span>
        </div>
        <p className="hint">
          {t('privacy')} <Link to="/confidentialite">{t('settings.privacyPolicy')}</Link>
        </p>
        <p className="hint data">
          {t('native.version', { version: APP_VERSION })}
        </p>
      </div>
    </main>
  );
}
