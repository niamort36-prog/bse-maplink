import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ServerBadge } from '../ui/ServerBadge';
import { usePlayerSession } from '../state/playerSession';
import { Icon } from '../ui/Icon';
import { SocialLinks } from '../ui/SocialLinks';
import bseLogo from './assets/bse-logo.png';

/** Site de Bravo Sierra Events, ouvert en touchant le logo. */
const BSE_SITE = 'https://bravosierraevents.com/';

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
    <main className="page home">
      <div className="topbar home-topbar">
        <ServerBadge />
        <Link className="btn btn-icon" to="/settings" aria-label={t('settings.title')}><Icon name="gear" /></Link>
      </div>
      {/* Titre de l'accueil : logo BSE (lien vers le site) et « MapLink » en grand. */}
      <header className="home-hero">
        <a className="home-logo" href={BSE_SITE} target="_blank" rel="noopener noreferrer" title={t('home.bseSite')}>
          <img src={bseLogo} alt="Bravo Sierra Events" />
        </a>
        <div>
          <h1 className="home-title">MapLink</h1>
          <p className="home-tagline">{t('app.tagline')}</p>
        </div>
      </header>
      <div className="home-tiles">
        {tiles.map((tile) => (
          <Link key={tile.to} to={tile.to} className="panel" style={{ textDecoration: 'none', color: 'inherit', borderLeft: '4px solid var(--gold)' }}>
            <h2 style={{ color: 'var(--gold)' }}>{tile.title}</h2>
            <span className="dim">{tile.hint}</span>
          </Link>
        ))}
      </div>
      <footer className="home-foot">
        <Link className="btn" to="/demo">▶ {t('demo.title')}</Link>
        <SocialLinks />
      </footer>
    </main>
  );
}
