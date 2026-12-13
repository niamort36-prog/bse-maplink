import { useTranslation } from 'react-i18next';
import { bearing, distance, formatBearing, formatDistance, type LonLat } from '../objects/geometry';
import { useSettings } from '../state/settings';
import { Icon } from '../ui/Icon';

/**
 * « Bloodhound » (§4.7) : distance et azimut en direct vers un allié ou un
 * marqueur, recalculés à chaque nouvelle position GPS ou de la cible. La
 * carte porte le trait et « distance · azimut » (map/trackLayer.ts) ; ce
 * bandeau garde le nom de la cible, l'azimut dans l'unité choisie et le bouton d'arrêt.
 */
export function Bloodhound({ name, target, me, onClose, onSight }: { name: string; target: LonLat | null; me: LonLat | null; onClose: () => void; onSight?: () => void }) {
  const { t } = useTranslation();
  const distanceUnit = useSettings((s) => s.distanceUnit);
  const angleUnit = useSettings((s) => s.angleUnit);
  let text: string;
  if (!target) text = t('tools.targetLost');
  else if (!me) text = t('tools.noFix');
  else {
    const b = bearing(me, target);
    text = `${formatDistance(distance(me, target), distanceUnit)} · ${formatBearing(b, angleUnit)}`;
  }
  return (
    <div className="bloodhound" role="status">
      <span className="dim">⟶ {name}</span> <strong className="data">{text}</strong>
      {onSight && target && (
        <button className="btn btn-icon" onClick={onSight} aria-label={t('tools.sight')} title={t('tools.sight')}>
          <Icon name="eye" />
        </button>
      )}
      <button className="btn btn-icon" onClick={onClose} aria-label={t('tools.stopTracking')}>✕</button>
    </div>
  );
}
