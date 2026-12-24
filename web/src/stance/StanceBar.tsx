import { useTranslation } from 'react-i18next';
import type { Stance } from '@bse/shared';
import { formatBearing, formatDistance } from '../objects/geometry';
import { useSettings } from '../state/settings';
import { Icon } from '../ui/Icon';
import type { PlacedSlot } from './ghosts';

/** Une seule unité d'angle : ces bandeaux se lisent en marchant. */
const useShortAngle = () => useSettings((s) => (s.angleUnit === 'mils' ? 'mils' : 'deg'));

/** Bandeau du chef (D121) : dispositif en cours, hommes en place, orientation, et « Quitter » qui lève les fantômes. */
export function StanceBar({ stance, placed, onTurn, onQuit }: { stance: Stance; placed: PlacedSlot[]; onTurn: (axis: number) => void; onQuit: () => void }) {
  const { t } = useTranslation();
  const distanceUnit = useSettings((s) => s.distanceUnit);
  const angleUnit = useShortAngle();
  return (
    <div className="stance-bar" role="status">
      <div className="stance-text">
        <strong>{stance.shape ? t(`stance.shape.${stance.shape}`) : t('stance.sector')} · {formatDistance(stance.spacing, distanceUnit)}</strong>
        <span className="dim">
          {t('stance.placed', { n: placed.filter((p) => !p.shown).length, total: placed.length })} · {t('stance.front', { b: formatBearing(stance.axis, angleUnit) })}
          {stance.leader && ` · ${t('stance.youCover', { b: formatBearing(stance.leader.facing, angleUnit) })}`}
        </span>
      </div>
      <button className="btn btn-icon" aria-label={t('stance.turnLeft')} title={t('stance.turnLeft')} onClick={() => onTurn((stance.axis + 315) % 360)}><Icon name="turnLeft" /></button>
      <button className="btn btn-icon" aria-label={t('stance.turnRight')} title={t('stance.turnRight')} onClick={() => onTurn((stance.axis + 45) % 360)}><Icon name="turnRight" /></button>
      <button className="btn btn-primary" onClick={onQuit}>{t('stance.quit')}</button>
    </div>
  );
}

/** Pastille d'un homme placé : distance et direction de sa place, puis ce qu'il doit couvrir. */
export function StanceChip({ slot, bearingTo, onLocate }: { slot: PlacedSlot; bearingTo: number | null; onLocate: () => void }) {
  const { t } = useTranslation();
  const distanceUnit = useSettings((s) => s.distanceUnit);
  const angleUnit = useShortAngle();
  const cover = t('stance.cover', { b: formatBearing(slot.facing, angleUnit) });
  return (
    <button className={`perk-chip stance-chip${slot.shown ? '' : ' in-place'}`} onClick={onLocate}>
      <Icon name={slot.shown ? 'sector' : 'check'} />
      {slot.shown && slot.away !== null && bearingTo !== null
        ? t('stance.myPlace', { d: formatDistance(slot.away, distanceUnit), b: formatBearing(bearingTo, angleUnit) })
        : t(slot.shown ? 'tools.noFix' : 'stance.inPlace')}
      <span className="data">{cover}</span>
    </button>
  );
}
