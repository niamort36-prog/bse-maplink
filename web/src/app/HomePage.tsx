import { lazy, Suspense, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ServerBadge } from '../ui/ServerBadge';
import { slotsOf, usePlayerSession } from '../state/playerSession';
import { refreshGames } from '../games/sessions';
import { APP_VERSION } from '../platform/appUpdate';
import { versionName } from '../../native.json';
import { Icon } from '../ui/Icon';
import { SocialLinks } from '../ui/SocialLinks';
import bseLogo from './assets/bse-logo.png';

/** Décor animé (D129) : ordinateur et tablette seulement ; le téléphone garde la photo fixe. */
const HomeScene = lazy(() => import('./HomeScene').then((m) => ({ default: m.HomeScene })));
const WIDE = window.matchMedia('(min-device-width: 600px) and (min-device-height: 600px)').matches;

/** Site de Bravo Sierra Events, ouvert en touchant le logo. */
const BSE_SITE = 'https://bravosierraevents.com/';

export function HomePage() {
  const { t } = useTranslation();
  const session = usePlayerSession();
  const { open, past } = session;
  // Partie finie depuis : elle passe dans « Mes parties » (D128).
  useEffect(() => void refreshGames(), []);
  // Parties et sandbox peuvent être ouverts côte à côte (D125, D128) : chacun a son entrée.
  const profiles = slotsOf(session).map((s) => s.profile);
  const games = profiles.filter((p) => !p.game.sandbox);
  const sandboxes = profiles.filter((p) => p.game.sandbox);
  const profile = games[0];
  const names = (list: typeof profiles) => list.map((p) => p.game.name).join(' · ');
  const entries: { to: string; title: string; hint: string; onClick?: () => void }[] = [
    // Session persistante (§4.1) : on revient dans la partie sans rescanner.
    profile
      ? { to: '/app', title: t('join.resume'), hint: profile.game.name, onClick: () => open(profile.game.id) }
      : { to: '/app', title: t('home.map'), hint: t('home.mapHint'), onClick: () => open(null) },
    { to: '/games', title: t('games.title'), hint: names(games) || (past.length ? t('games.pastCount', { count: past.length }) : t('games.hint')) },
    { to: '/join', title: t('home.join'), hint: t('home.joinHint') },
    { to: '/sandbox', title: t('home.sandbox'), hint: names(sandboxes) || t('home.sandboxHint') },
    { to: '/console', title: t('home.console'), hint: t('home.consoleHint') },
  ];
  return (
    <main className="home">
      {/* Vue aérienne IGN (Caroux), embarquée : l'accueil s'affiche aussi hors ligne. */}
      <div className="home-view" aria-hidden={WIDE}>
        <div className={WIDE ? 'home-ground live' : 'home-ground'}>
          {WIDE && <Suspense><HomeScene /></Suspense>}
        </div>
        {/* Licence Ouverte : sur grand écran, la mention est dans les réglages (« À propos »). */}
        {!WIDE && <small className="home-credit">© IGN</small>}
      </div>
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
        {entries.map(({ to, title, hint, onClick }) => (
          <Link key={title} to={to} className="home-entry" onClick={onClick}><h2>{title}</h2><span>{hint}</span></Link>
        ))}
      </nav>
      <footer className="home-foot">
        <Link className="btn" to="/demo"><i className="home-play" aria-hidden="true" />{t('demo.title')}</Link>
        <SocialLinks />
        {/* Numéro lisible, puis empreinte du code : elle change à chaque mise en ligne. */}
        <small className="home-version">v{versionName} · {APP_VERSION.slice(0, 7)}</small>
      </footer>
    </main>
  );
}
