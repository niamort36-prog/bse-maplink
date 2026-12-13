import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { perkPhase, type PerkActivation } from '@bse/shared';
import { Icon, perkIcon } from '../ui/Icon';
import { useSettings } from '../state/settings';

export const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Perks en cours de mon équipe (§5.1) : compte à rebours, état (en route, actif, brouillé). */
export function PerkBar({
  activations,
  teamId,
  now,
  onLocate,
  children,
}: {
  activations: PerkActivation[];
  teamId: string | null;
  now: number;
  onLocate: (a: PerkActivation) => void;
  /** Autres pastilles d'état (captures de drapeau en cours). */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const mine = activations.filter((a) => a.teamId === teamId);
  const extra = Array.isArray(children) ? children.some(Boolean) : Boolean(children);
  const ref = useRef<HTMLDivElement>(null);
  const shown = mine.length > 0 || extra;
  const compact = useSettings((s) => s.compactGameInfo);
  // En portrait, la barre se range juste sous l'encadré du joueur (map/map.css) : on suit
  // la hauteur réelle de cet encadré (--hud-h), qui change avec son contenu.
  useLayoutEffect(() => {
    const host = ref.current?.parentElement;
    const hud = host?.querySelector<HTMLElement>(':scope > .map-hud');
    if (!host || !hud) return;
    const set = () => host.style.setProperty('--hud-h', `${Math.ceil(hud.getBoundingClientRect().height)}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(hud);
    return () => {
      ro.disconnect();
      host.style.removeProperty('--hud-h');
    };
  }, [shown]);
  if (!shown) return null;
  return (
    <div className={`perk-bar${compact ? ' compact' : ''}`} role="status" ref={ref}>
      {children}
      {mine.map((a) => {
        const phase = perkPhase(a, now);
        const text =
          phase === 'inbound'
            ? // Réduit : le temps seul, la bordure en pointillés dit déjà « en route ».
              compact
              ? mmss(Date.parse(a.startsAt) - now)
              : t('perks.inbound', { t: mmss(Date.parse(a.startsAt) - now) })
            : phase === 'neutralized'
              ? t('perks.jammedShort')
              : mmss(Date.parse(a.endsAt) - now);
        return (
          <button key={a.id} className={`perk-chip perk-${phase}`} onClick={() => onLocate(a)} title={t(`perks.ids.${a.perkId}`)}>
            <Icon name={perkIcon(a.perkId)} /> <span className="perk-name">{t(`perks.ids.${a.perkId}`)}</span> <span className="data">{text}</span>
          </button>
        );
      })}
    </div>
  );
}
