import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ServerBadge } from '../ui/ServerBadge';
import { usePlayerSession } from '../state/playerSession';
import { Icon } from '../ui/Icon';

export function HomePage() {
  const { t } = useTranslation();
  const profile = usePlayerSession((s) => s.profile);
  const tiles = [
    // Session persistante (§4.1) : on revient dans la partie sans rescanner.
    ...(profile ? [{ to: '/app', title: t('join.resume'), hint: profile.game.name }] : []),
    { to: '/console', title: t('home.console'), hint: t('home.consoleHint') },
    { to: '/join', title: t('home.join'), hint: t('home.joinHint') },
    ...(profile ? [] : [{ to: '/app', title: t('home.map'), hint: t('home.mapHint') }]),
  ];
  return (
    <main className="page">
      <div className="topbar">
        <span className="brand">BSE <small>MapLink</small></span>
        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
          <ServerBadge />
          <Link className="btn btn-icon" to="/settings" aria-label={t('settings.title')}><Icon name="gear" /></Link>
        </div>
      </div>
      <h1>{t('app.tagline')}</h1>
      <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', marginTop: '1.5rem' }}>
        {tiles.map((tile) => (
          <Link key={tile.to} to={tile.to} className="panel" style={{ textDecoration: 'none', color: 'inherit', borderLeft: '4px solid var(--gold)' }}>
            <h2 style={{ color: 'var(--gold)' }}>{tile.title}</h2>
            <span className="dim">{tile.hint}</span>
          </Link>
        ))}
      </div>
    </main>
  );
}
