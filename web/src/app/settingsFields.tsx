import { CONTACT_URL } from '../ui/SocialLinks';
import { useTranslation } from 'react-i18next';
import type { MouseEvent } from 'react';
import { Link } from 'react-router';
import { LANGUAGES, type Language } from '../i18n';
import { STRIP_ITEMS, useSettings } from '../state/settings';
import { wakeLockSupported } from '../platform/wakeLock';
import { APP_VERSION } from '../platform/appUpdate';
import { isNative } from '../platform/native';
import { saveFile } from '../platform/files';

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

/** Grille de la carte, choix d'un marqueur (D132) et contenu du bandeau d'état (D135). */
export function MapChoiceFields({ prefix = '' }: { prefix?: string }) {
  const { t } = useTranslation();
  const settings = useSettings();
  return (
    <>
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
      <details className="fold">
        <summary>{t('mapSettings.strip')}</summary>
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
      </details>
    </>
  );
}

/** Écran allumé, économie de batterie et économie automatique. */
export function PowerFields({ prefix = '' }: { prefix?: string }) {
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
