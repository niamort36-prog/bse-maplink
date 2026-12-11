import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';

/** Arrivée par QR (§4.1). Le scan et l'adhésion arrivent en phase 2. */
export function JoinPage() {
  const { t } = useTranslation();
  const { token } = useParams();
  return (
    <main className="page">
      <div className="topbar">
        <h1>{t('join.title')}</h1>
        <Link className="btn" to="/">{t('common.back')}</Link>
      </div>
      <div className="panel">
        {token && <p>{t('join.token')} <span className="data dim">{token.slice(0, 8)}…</span></p>}
        <p className="dim">{t('join.soon')}</p>
      </div>
    </main>
  );
}
