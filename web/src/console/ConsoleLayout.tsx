import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router';
import type { Account } from '@bse/shared';
import { api } from '../api/client';
import { useSession } from '../state/session';
import { ServerBadge } from '../ui/ServerBadge';

/** Cadre commun de la console : session obligatoire, barre du haut. */
export function ConsoleLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { token, account, signIn, signOut } = useSession();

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
        <Link className="brand" to="/console">BSE <small>{t('console.title')}</small></Link>
        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <ServerBadge />
          {account.role === 'superadmin' && <Link className="btn" to="/console/api-keys">{t('console.apiKeys')}</Link>}
          {account.role === 'superadmin' && <span className="badge" data-status="online">{t('console.superadmin')}</span>}
          <span className="dim">{account.displayName}</span>
          <button className="btn" onClick={logout}>{t('auth.logout')}</button>
        </div>
      </div>
      {children}
    </main>
  );
}
