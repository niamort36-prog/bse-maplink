import { useTranslation } from 'react-i18next';
import type { ZoneAlert } from '@bse/shared';
import { hhmm } from '../objects/render';

/**
 * Alertes de zone reçues (§3.3), empilées en haut de l'écran ; un toucher les ferme.
 * « Voir » centre la carte sur la zone quand elle est visible du joueur.
 */
export function ZoneAlerts({
  alerts,
  onDismiss,
  canShow,
  onShow,
}: {
  alerts: Array<ZoneAlert & { key: string }>;
  onDismiss: (key: string) => void;
  canShow?: (zoneId: string) => boolean;
  onShow?: (zoneId: string) => void;
}) {
  const { t } = useTranslation();
  if (alerts.length === 0) return null;
  return (
    <div className="zone-alerts" role="alert">
      {alerts.map((a) => (
        <div key={a.key} className={`zone-alert zone-alert-${a.event}`}>
          <button className="zone-alert-body" onClick={() => onDismiss(a.key)} aria-label={t('zones.dismissAlert')}>
            <span aria-hidden>{a.event === 'enter' ? '⤓' : '⤒'}</span>
            <span>
              {a.zoneName && <strong>{a.zoneName}</strong>} <span className="data dim">{hhmm(a.at)}</span>
              <br />
              {a.message}
            </span>
          </button>
          {onShow && canShow?.(a.zoneId) && (
            <button
              className="btn zone-alert-show"
              onClick={() => {
                onShow(a.zoneId);
                onDismiss(a.key);
              }}
            >
              {t('zones.showZone')}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
