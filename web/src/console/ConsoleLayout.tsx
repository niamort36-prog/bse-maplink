import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation } from 'react-router';
import type { Account } from '@bse/shared';
import { api } from '../api/client';
import { useSession } from '../state/session';
import { ServerBadge } from '../ui/ServerBadge';
import { Icon } from '../ui/Icon';
import logo from '../app/assets/bse-logo.png';
import { NavItem } from './GameNav';
import './console.css';

/**
 * Cadre commun de la console (D118) : session obligatoire, menu à gauche sur grand écran,
 * barre du haut et menu qui défile sur téléphone. `head` = titre de la page, au-dessus du menu sur téléphone.
 */
export function ConsoleLayout({ nav, head, children }: { nav?: ReactNode; head?: ReactNode; children: ReactNode }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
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
      <div className="console-side">
        <Link className="brand" to="/console">
          <img src={logo} alt="" />
          <span>MapLink <small>{t('console.title')}</small></span>
        </Link>
        {nav ?? (
          <nav className="console-nav">
            <NavItem to="/console" icon="home" label={t('console.games')} current={pathname === '/console'} />
            {account.role === 'superadmin' && <NavItem to="/console/api-keys" icon="key" label={t('console.apiKeys')} current={pathname === '/console/api-keys'} />}
          </nav>
        )}
        <div className="console-account">
          <ServerBadge />
          <span className="dim hide-phone" title={account.role === 'superadmin' ? t('console.superadmin') : undefined}>{account.displayName}</span>
          {/* Retour à l'accueil de l'app (rejoindre une partie, carte, réglages) sans se déconnecter. */}
          <Link className="btn btn-icon" to="/" title={t('console.home')} aria-label={t('console.home')}><Icon name="home" /></Link>
          <button className="btn btn-icon" onClick={logout} title={t('auth.logout')} aria-label={t('auth.logout')}><Icon name="logout" /></button>
        </div>
      </div>
      {head && <header className="console-head">{head}</header>}
      <div className="console-main">{children}</div>
    </main>
  );
}
