import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { Icon } from '../ui/Icon';

/**
 * QR d'un drapeau scanné avec l'appareil photo du téléphone, hors de l'app
 * (D71) : on explique comment capturer. La capture elle-même se fait depuis
 * la carte, en touchant le drapeau puis « Capturer ».
 */
export function FlagCodePage() {
  const { t } = useTranslation();
  const { code = '' } = useParams();
  return (
    <main className="page stack" style={{ maxWidth: 520 }}>
      <h1 style={{ margin: 0 }}>
        <Icon name="flag" /> {t('flags.qrPageTitle')}
      </h1>
      <p>{t('flags.qrPageText')}</p>
      <p className="hint">
        {t('flags.code')} : <span className="data">{code.toUpperCase()}</span>
      </p>
      <Link className="btn btn-primary" to="/app">{t('flags.openMap')}</Link>
    </main>
  );
}
