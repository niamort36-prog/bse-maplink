import { CONTACT_URL } from '../ui/SocialLinks';
import { useTranslation } from 'react-i18next';
import { useState, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { LANGUAGES, type Language } from '../i18n';
import { STRIP_ITEMS, useSettings } from '../state/settings';
import { ANGLE_UNITS, DISTANCE_UNITS, formatBearing, formatDistance, type AngleUnit, type DistanceUnit } from '../objects/geometry';
import { COORD_FORMATS, formatCoords, type CoordFormat } from '../tools/coords';
import { wakeLockSupported } from '../platform/wakeLock';
import { APP_VERSION } from '../platform/appUpdate';
import { isNative } from '../platform/native';
import { saveFile } from '../platform/files';
import { speak, speechSupported } from '../platform/speech';
import { NEAR_RANGES } from '../voice/announce';

/*
 * Réglages de l'appareil partagés entre la page Réglages de l'accueil et la
 * fenêtre « Réglages » de la carte : les deux montrent les mêmes, au même endroit
 * de stockage (useSettings).
 */

/** Guide PDF des fonctionnalités (D82), servi avec l'app : docs/guide, `npm run guide`. */
export const GUIDE_URL = `${import.meta.env.BASE_URL}guide/BSE-MapLink-guide.pdf`;
const GUIDE_FILE = 'BSE-MapLink-guide.pdf';

/** Ouvre le guide : nouvel onglet dans le navigateur ; dans l'app, menu de partage (ouvrir avec un lecteur PDF). */
async function openGuide(e: MouseEvent<HTMLAnchorElement>) {
  if (!isNative) return;
  e.preventDefault();
  const res = await fetch(GUIDE_URL);
  if (res.ok) await saveFile(await res.blob(), GUIDE_FILE);
}

export function GuideButton({ className = 'btn btn-primary' }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <a className={className} href={GUIDE_URL} target="_blank" rel="noopener noreferrer" onClick={(e) => void openGuide(e)}>
      {t('settings.guideOpen')}
    </a>
  );
}

export function LanguageField({ id = 'lang' }: { id?: string }) {
  const { t, i18n } = useTranslation();
  const settings = useSettings();
  return (
    <div className="field">
      <label htmlFor={id}>{t('settings.language')}</label>
      <select
        id={id}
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
  );
}

/** Menu déroulant des réglages (D137) : un seul ouvert à la fois (`name`). */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="settings-group" name="settings">
      <summary>{title}</summary>
      <div className="settings-body">{children}</div>
    </details>
  );
}

/** Point d'exemple quand le GPS ne répond pas encore (Saint-Just-le-Martel). */
const SAMPLE: [number, number] = [1.3926, 45.8622];

/** Unités, carte, bandeau, batterie : les menus communs à la page Réglages et à la fenêtre de la carte. */
export function SettingsGroups({ prefix = '', position = null }: { prefix?: string; position?: [number, number] | null }) {
  const { t } = useTranslation();
  const settings = useSettings();
  const [lon, lat] = position ?? SAMPLE;
  return (
    <>
      <SettingsGroup title={t('mapSettings.groups.units')}>
        <div className="field">
          <label htmlFor={`${prefix}coords`}>{t('tools.coords')}</label>
          <select id={`${prefix}coords`} value={settings.coordFormat} onChange={(e) => settings.set({ coordFormat: e.target.value as CoordFormat })}>
            {COORD_FORMATS.map((f) => (
              <option key={f} value={f}>{t(`tools.formats.${f}`)}</option>
            ))}
          </select>
          <span className="hint data">{formatCoords(lon, lat, settings.coordFormat)}</span>
        </div>
        <div className="field">
          <label htmlFor={`${prefix}distance`}>{t('mapSettings.distance')}</label>
          <select id={`${prefix}distance`} value={settings.distanceUnit} onChange={(e) => settings.set({ distanceUnit: e.target.value as DistanceUnit })}>
            {DISTANCE_UNITS.map((u) => (
              <option key={u} value={u}>{t(`mapSettings.distanceUnits.${u}`)}</option>
            ))}
          </select>
          <span className="hint data">{formatDistance(100, settings.distanceUnit)} · {formatDistance(3200, settings.distanceUnit)}</span>
        </div>
        <div className="field">
          <label htmlFor={`${prefix}angle`}>{t('mapSettings.angle')}</label>
          <select id={`${prefix}angle`} value={settings.angleUnit} onChange={(e) => settings.set({ angleUnit: e.target.value as AngleUnit })}>
            {ANGLE_UNITS.map((u) => (
              <option key={u} value={u}>{t(`mapSettings.angleUnits.${u}`)}</option>
            ))}
          </select>
          <span className="hint data">{formatBearing(316, settings.angleUnit)}</span>
        </div>
      </SettingsGroup>

      <SettingsGroup title={t('mapSettings.groups.map')}>
        <div className="field">
          <label htmlFor={`${prefix}night`}>{t('map.night')}</label>
          <button id={`${prefix}night`} className="btn" aria-pressed={settings.nightMode} onClick={() => settings.set({ nightMode: !settings.nightMode })}>
            {settings.nightMode ? 'ON' : 'OFF'}
          </button>
          <span className="hint">{t('map.nightHint')}</span>
        </div>
        <div className="field">
          <label htmlFor={`${prefix}layout`}>{t('mapSettings.layout')}</label>
          <select id={`${prefix}layout`} value={settings.mapLayout} onChange={(e) => settings.set({ mapLayout: e.target.value as 'side' | 'bars' })}>
            <option value="side">{t('mapSettings.layouts.side')}</option>
            <option value="bars">{t('mapSettings.layouts.bars')}</option>
          </select>
          <span className="hint">{t('mapSettings.layoutHint')}</span>
        </div>
        <div className="field">
          <label htmlFor={`${prefix}messages`}>{t('mapSettings.mapMessages')}</label>
          <button id={`${prefix}messages`} className="btn" aria-pressed={settings.mapMessages} onClick={() => settings.set({ mapMessages: !settings.mapMessages })}>
            {settings.mapMessages ? 'ON' : 'OFF'}
          </button>
          <span className="hint">{t('mapSettings.mapMessagesHint')}</span>
        </div>
        <div className="field">
          <label htmlFor={`${prefix}grid`}>{t('mapSettings.grid')}</label>
          <select id={`${prefix}grid`} value={settings.gridFormat} onChange={(e) => settings.set({ gridFormat: e.target.value as 'mgrs' | 'dd' })}>
            <option value="mgrs">{t('mapSettings.gridFormats.mgrs')}</option>
            <option value="dd">{t('mapSettings.gridFormats.dd')}</option>
          </select>
          <span className="hint">{t('mapSettings.gridHint')}</span>
        </div>
        <div className="field">
          <label htmlFor={`${prefix}markers`}>{t('mapSettings.markerMenu')}</label>
          <select id={`${prefix}markers`} value={settings.markerMenu} onChange={(e) => settings.set({ markerMenu: e.target.value as 'wheel' | 'list' })}>
            <option value="wheel">{t('mapSettings.markerMenus.wheel')}</option>
            <option value="list">{t('mapSettings.markerMenus.list')}</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${prefix}compact`}>{t('mapSettings.compactGameInfo')}</label>
          <button id={`${prefix}compact`} className="btn" aria-pressed={settings.compactGameInfo} onClick={() => settings.set({ compactGameInfo: !settings.compactGameInfo })}>
            {settings.compactGameInfo ? 'ON' : 'OFF'}
          </button>
          <span className="hint">{t('mapSettings.compactGameInfoHint')}</span>
        </div>
      </SettingsGroup>

      <SettingsGroup title={t('voice.title')}>
        <VoiceFields prefix={prefix} />
      </SettingsGroup>

      <SettingsGroup title={t('mapSettings.strip')}>
        <div className="strip-choice">
          {STRIP_ITEMS.map((item) => (
            <label key={item} className="check">
              <input
                type="checkbox"
                checked={!settings.stripHidden.includes(item)}
                onChange={(e) => settings.set({ stripHidden: e.target.checked ? settings.stripHidden.filter((i) => i !== item) : [...settings.stripHidden, item] })}
              />
              {t(`mapSettings.stripItems.${item}`)}
            </label>
          ))}
        </div>
        <p className="hint">{t('mapSettings.stripHint')}</p>
      </SettingsGroup>

      <SettingsGroup title={t('mapSettings.groups.power')}>
        <PowerFields prefix={prefix} />
      </SettingsGroup>
    </>
  );
}

/** Annonces vocales (D170) : ce que l'appareil lit à voix haute. */
function VoiceFields({ prefix }: { prefix: string }) {
  const { t, i18n } = useTranslation();
  const settings = useSettings();
  const [silent, setSilent] = useState(false);
  if (!speechSupported) return <p className="hint">{t(isNative ? 'voice.needsUpdate' : 'voice.unsupported')}</p>;
  const test = async () => setSilent(!(await speak(t('voice.sample'), i18n.language.startsWith('en') ? 'en' : 'fr')));
  return (
    <>
      {(['voiceMessages', 'voiceMarkers'] as const).map((key) => (
        <div key={key} className="field">
          <label htmlFor={`${prefix}${key}`}>{t(`voice.${key}`)}</label>
          <button id={`${prefix}${key}`} className="btn" aria-pressed={settings[key]} onClick={() => settings.set({ [key]: !settings[key] })}>
            {settings[key] ? 'ON' : 'OFF'}
          </button>
          <span className="hint">{t(`voice.${key}Hint`)}</span>
        </div>
      ))}
      <div className="field">
        <label htmlFor={`${prefix}voiceNear`}>{t('voice.voiceNear')}</label>
        <select id={`${prefix}voiceNear`} value={settings.voiceNear} onChange={(e) => settings.set({ voiceNear: Number(e.target.value) })}>
          <option value={0}>{t('voice.off')}</option>
          {NEAR_RANGES.map((m) => (
            <option key={m} value={m}>{t('voice.within', { distance: formatDistance(m, settings.distanceUnit) })}</option>
          ))}
        </select>
        <span className="hint">{t('voice.voiceNearHint')}</span>
      </div>
      <button className="btn" onClick={() => void test()}>{t('voice.test')}</button>
      {silent && <p className="hint" role="alert">{t('voice.noVoice')}</p>}
      <p className="hint">{t('voice.hint')}</p>
    </>
  );
}

/** Écran allumé, économie de batterie et économie automatique. */
function PowerFields({ prefix = '' }: { prefix?: string }) {
  const { t } = useTranslation();
  const settings = useSettings();
  return (
    <>
      <div className="field">
        <label htmlFor={`${prefix}keepAwake`}>{t('settings.keepAwake')}</label>
        <button
          id={`${prefix}keepAwake`}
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
        <label htmlFor={`${prefix}economy`}>{t('live.economy')}</label>
        <button id={`${prefix}economy`} className="btn" aria-pressed={settings.economy} onClick={() => settings.set({ economy: !settings.economy })}>
          {settings.economy ? 'ON' : 'OFF'}
        </button>
        <span className="hint">{t('live.economyHint')}</span>
      </div>
      <div className="field">
        <label htmlFor={`${prefix}economyAuto`}>{t('live.economyAutoLabel')}</label>
        <button id={`${prefix}economyAuto`} className="btn" aria-pressed={settings.economyAuto} onClick={() => settings.set({ economyAuto: !settings.economyAuto })}>
          {settings.economyAuto ? 'ON' : 'OFF'}
        </button>
        <span className="hint">{t('live.economyAutoHint')}</span>
      </div>
    </>
  );
}

export function ApiUrlField({ id = 'api' }: { id?: string }) {
  const { t } = useTranslation();
  const settings = useSettings();
  return (
    <div className="field">
      <label htmlFor={id}>{t('settings.apiUrl')}</label>
      <input
        id={id}
        className="data"
        inputMode="url"
        placeholder={import.meta.env.VITE_API_URL || 'http://localhost:3000'}
        value={settings.apiUrl}
        onChange={(e) => settings.set({ apiUrl: e.target.value })}
      />
      <span className="hint">{t('settings.apiUrlHint')}</span>
    </div>
  );
}

/** Règles de confidentialité et numéro de version. */
export function AboutLines() {
  const { t } = useTranslation();
  return (
    <>
      <p className="hint">
        {t('privacy')} <Link to="/confidentialite">{t('settings.privacyPolicy')}</Link>
      </p>
      {/* Contact publié (règles Apple 1.2 et 1.5, D108). */}
      <p className="hint">
        <strong>{t('moderation.contact')}</strong> : {t('moderation.contactHint')}{' '}
        <a href={CONTACT_URL} target="_blank" rel="noreferrer">bravosierraevents.com</a>
      </p>
      <p className="hint">{t('settings.photoCredit')}</p>
      <p className="hint data">{t('native.version', { version: APP_VERSION })}</p>
    </>
  );
}
