import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { AboutLines, ApiUrlField, GuideButton, LanguageField, SettingsGroup, SettingsGroups } from './settingsFields';

export function SettingsPage() {
  const { t } = useTranslation();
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
        <SettingsGroups />
        <SettingsGroup title={t('settings.apiUrl')}><ApiUrlField /></SettingsGroup>
        <AboutLines />
      </div>
    </main>
  );
}
