import type { ReactNode } from 'react';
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
  if (mine.length === 0 && !extra) return null;
  return (
    <div className="perk-bar" role="status">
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
          <button key={a.id} className={`perk-chip perk-${phase}`} onClick={() => onLocate(a)}>
            <Icon name={perkIcon(a.perkId)} /> {t(`perks.ids.${a.perkId}`)} <span className="data">{text}</span>
          </button>
        );
      })}
    </div>
  );
}
