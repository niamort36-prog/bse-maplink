import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router';
import type { Account } from '@bse/shared';
import { api } from '../api/client';
import { useSession } from '../state/session';
import { ServerBadge } from '../ui/ServerBadge';
import { Icon } from '../ui/Icon';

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
    <main className="page console">
      <div className="topbar">
        <Link className="brand" to="/console">BSE <small>{t('console.title')}</small></Link>
        <div className="console-account">
          <ServerBadge />
          {/* Retour à l'accueil de l'app (rejoindre une partie, carte, réglages) sans se déconnecter. */}
          <Link className="btn" to="/" title={t('console.home')} aria-label={t('console.home')}>
            <Icon name="home" /> <span className="hide-phone">{t('console.home')}</span>
          </Link>
          {account.role === 'superadmin' && <Link className="btn" to="/console/api-keys">{t('console.apiKeys')}</Link>}
          {account.role === 'superadmin' && <span className="badge hide-phone" data-status="online">{t('console.superadmin')}</span>}
          <span className="dim hide-phone">{account.displayName}</span>
          <button className="btn" onClick={logout}>{t('auth.logout')}</button>
        </div>
      </div>
      {children}
    </main>
  );
}
