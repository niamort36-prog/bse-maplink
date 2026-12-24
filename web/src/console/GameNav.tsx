import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Icon, type IconName } from '../ui/Icon';

export function NavItem({ to, icon, label, current }: { to: string; icon: IconName; label: string; current: boolean }) {
  return (
    <Link className="nav-item" to={to} aria-current={current ? 'page' : undefined}>
      <Icon name={icon} /> {label}
    </Link>
  );
}

/** Fenêtres d'une partie, rangées dans l'ordre où l'orga s'en sert (D118). */
const GROUPS = {
  prepare: { general: 'gear', teams: 'group', units: 'orbat', invites: 'qr' },
  tune: { modes: 'flag', perks: 'perks', missions: 'pin' },
  play: { live: 'live', members: 'list', replay: 'play' },
  connect: { integrations: 'link' },
} as const satisfies Record<string, Record<string, IconName>>;

type KeysOf<T> = T extends unknown ? keyof T : never;
export type GameTab = KeysOf<(typeof GROUPS)[keyof typeof GROUPS]>;
export const GAME_TABS = Object.values(GROUPS).flatMap((g) => Object.keys(g)) as GameTab[];

/** Menu d'une partie : à gauche sur grand écran, une ligne qui défile sur téléphone. */
export function GameNav({ gameId, current }: { gameId: string; current: GameTab }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLElement>(null);
  // Sur téléphone, la fenêtre ouverte reste visible dans la ligne.
  useEffect(() => void ref.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), [current]);
  return (
    <nav className="console-nav" ref={ref}>
      <Link className="nav-back" to="/console">← {t('console.games')}</Link>
      {Object.entries(GROUPS).map(([group, tabs]) => (
        <div key={group} className="nav-group">
          <span className="nav-title">{t(`console.groups.${group}`)}</span>
          {(Object.entries(tabs) as Array<[GameTab, IconName]>).map(([id, icon]) => (
            <NavItem key={id} to={id === 'replay' ? `/console/games/${gameId}/replay` : `/console/games/${gameId}#${id}`} icon={icon} label={t(`console.tabs.${id}`)} current={id === current} />
          ))}
        </div>
      ))}
    </nav>
  );
}
