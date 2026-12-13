import { useTranslation } from 'react-i18next';
import type { ZoneAlert } from '@bse/shared';
import { hhmm } from '../objects/render';

/** Alertes de zone reçues (§3.3), empilées en haut de l'écran ; un toucher les ferme. */
export function ZoneAlerts({ alerts, onDismiss }: { alerts: Array<ZoneAlert & { key: string }>; onDismiss: (key: string) => void }) {
  const { t } = useTranslation();
  if (alerts.length === 0) return null;
  return (
    <div className="zone-alerts" role="alert">
      {alerts.map((a) => (
        <button key={a.key} className={`zone-alert zone-alert-${a.event}`} onClick={() => onDismiss(a.key)} aria-label={t('zones.dismissAlert')}>
          <span aria-hidden>{a.event === 'enter' ? '⤓' : '⤒'}</span>
          <span>
            {a.zoneName && <strong>{a.zoneName}</strong>} <span className="data dim">{hhmm(a.at)}</span>
            <br />
            {a.message}
          </span>
        </button>
      ))}
    </div>
  );
}
