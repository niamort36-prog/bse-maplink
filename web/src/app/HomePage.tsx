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
  // La première entrée est la grande touche dorée.
  const entries = [
    // Session persistante (§4.1) : on revient dans la partie sans rescanner.
    ...(profile ? [{ to: '/app', title: t('join.resume'), hint: profile.game.name }] : []),
    { to: '/join', title: t('home.join'), hint: t('home.joinHint') },
    { to: '/console', title: t('home.console'), hint: t('home.consoleHint') },
    ...(profile ? [] : [{ to: '/app', title: t('home.map'), hint: t('home.mapHint') }]),
  ];
  return (
    <main className="home">
      {/* Vue aérienne IGN (Caroux), embarquée : l'accueil s'affiche aussi hors ligne. */}
      <div className="home-view"><small className="home-credit">© IGN</small></div>
      <a className="home-logo" href={BSE_SITE} target="_blank" rel="noopener noreferrer" title={t('home.bseSite')}>
        <img src={bseLogo} alt="Bravo Sierra Events" />
      </a>
      <div className="home-top">
        <ServerBadge />
        <Link className="btn btn-icon" to="/settings" aria-label={t('settings.title')}><Icon name="gear" /></Link>
      </div>
      <header className="home-head">
        <h1 className="home-title">MapLink</h1>
        <p className="home-tagline">{t('app.tagline')}</p>
      </header>
      <nav className="home-menu">
        {entries.map((entry) => (
          <Link key={entry.to} to={entry.to}>
            <h2>{entry.title}</h2>
            <span>{entry.hint}</span>
          </Link>
        ))}
      </nav>
      <footer className="home-foot">
        <Link className="btn" to="/demo"><i className="home-play" aria-hidden="true" />{t('demo.title')}</Link>
        <SocialLinks />
      </footer>
    </main>
  );
}
