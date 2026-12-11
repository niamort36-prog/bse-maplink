import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router';
import type { Account } from '@bse/shared';
import { api } from '../api/client';
import { useSession } from '../state/session';
import { useSettings } from '../state/settings';
import { TacticalMap } from '../map/TacticalMap';
import { ServerBadge } from '../ui/ServerBadge';

/** Console orga (§3). Phase 1 : session, aperçu carte ; les parties arrivent en phase 2. */
export function ConsoleHome() {
  const { t } = useTranslation();
  const { token, account, signIn, signOut } = useSession();
  const basemap = useSettings((s) => s.basemap);

  // Revalide la session au chargement ; un 401 déconnecte (client.ts).
  useEffect(() => {
    if (!token) return;
    api<Account>('/auth/me')
      .then((a) => signIn(token, a))
      .catch(() => {});
  }, [token, signIn]);

  if (!token || !account) return <Navigate to="/console/login" replace />;

  const logout = () => {
    void api('/auth/logout', { method: 'POST' }).catch(() => {});
    signOut();
  };

  return (
    <main className="page" style={{ maxWidth: 1200 }}>
      <div className="topbar">
        <Link className="brand" to="/">BSE <small>{t('console.title')}</small></Link>
        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <ServerBadge />
          {account.role === 'superadmin' && <span className="badge" data-status="online">{t('console.superadmin')}</span>}
          <span className="dim">{account.displayName}</span>
          <button className="btn" onClick={logout}>{t('auth.logout')}</button>
        </div>
      </div>
      <h1>{t('console.welcome', { name: account.displayName })}</h1>
      <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
        <section className="panel">
          <h2>{t('console.games')}</h2>
          <p className="dim">{t('console.noGames')}</p>
        </section>
        <section className="panel" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ position: 'relative', height: 360 }}>
            <TacticalMap basemap={basemap} />
          </div>
        </section>
      </div>
    </main>
  );
}
