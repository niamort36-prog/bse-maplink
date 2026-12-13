import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { perkPhase, type PerkActivation } from '@bse/shared';
import { Icon, perkIcon } from '../ui/Icon';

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
  // En portrait, la barre se cale tout en haut : sa hauteur réelle (--perk-bar-h) pousse
  // l'encadré de position juste en dessous (map/map.css).
  useLayoutEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    const set = () => host.style.setProperty('--perk-bar-h', `${Math.ceil(el.getBoundingClientRect().height) + 6}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => {
      ro.disconnect();
      host.style.removeProperty('--perk-bar-h');
    };
  }, [shown]);
  if (!shown) return null;
  return (
    <div className="perk-bar" role="status" ref={ref}>
      {children}
      {mine.map((a) => {
        const phase = perkPhase(a, now);
        const text =
          phase === 'inbound'
            ? t('perks.inbound', { t: mmss(Date.parse(a.startsAt) - now) })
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
