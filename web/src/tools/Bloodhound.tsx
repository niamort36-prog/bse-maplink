import { useTranslation } from 'react-i18next';
import { bearing, distance, formatDistance, toMils, type LonLat } from '../objects/geometry';

/**
 * « Bloodhound » (§4.7) : distance et azimut en direct vers un allié ou un
 * marqueur, recalculés à chaque nouvelle position GPS ou de la cible. La
 * carte porte le trait et « distance · azimut » (map/trackLayer.ts) ; ce
 * bandeau garde le nom de la cible, les millièmes et le bouton d'arrêt.
 */
export function Bloodhound({ name, target, me, onClose }: { name: string; target: LonLat | null; me: LonLat | null; onClose: () => void }) {
  const { t } = useTranslation();
  let text: string;
  if (!target) text = t('tools.targetLost');
  else if (!me) text = t('tools.noFix');
  else {
    const b = bearing(me, target);
    text = `${formatDistance(distance(me, target))} · ${String(toMils(b)).padStart(4, '0')} ‰`;
  }
  return (
    <div className="bloodhound" role="status">
      <span className="dim">⟶ {name}</span> <strong className="data">{text}</strong>
      <button className="btn btn-icon" onClick={onClose} aria-label={t('tools.stopTracking')}>✕</button>
    </div>
  );
}
