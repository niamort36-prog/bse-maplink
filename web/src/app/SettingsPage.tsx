import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { COORD_FORMATS, type CoordFormat } from '../tools/coords';
import { useSettings } from '../state/settings';
import { ANGLE_UNITS, DISTANCE_UNITS, type AngleUnit, type DistanceUnit } from '../objects/geometry';
import { AboutLines, ApiUrlField, GuideButton, LanguageField, MapChoiceFields, PowerFields } from './settingsFields';

export function SettingsPage() {
  const { t } = useTranslation();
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
        <GuideButton />
      </div>
      <div className="panel">
        <LanguageField />
        <PowerFields />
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
        <MapChoiceFields />
        <ApiUrlField />
        <AboutLines />
      </div>
    </main>
  );
}
