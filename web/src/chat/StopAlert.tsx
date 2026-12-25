import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import type { Order } from '@bse/shared';
import { hhmm } from '../objects/render';
import { vibrate } from '../platform/notify';
import { beep } from '../platform/sound';
import { Icon } from '../ui/Icon';

/** Rappel sonore et vibration tant que le joueur n'a pas répondu. */
const REPEAT_MS = 3_000;

/** Arrêt de jeu (D142) : tout l'écran, par-dessus tout le reste, jusqu'à « Bien reçu ». */
export function StopAlert({ order, onAck }: { order: Order; onAck: () => void }) {
  const { t } = useTranslation();
  useEffect(() => {
    const ring = () => {
      beep(true);
      vibrate([400, 150, 400]);
    };
    ring();
    const id = window.setInterval(ring, REPEAT_MS);
    return () => window.clearInterval(id);
  }, [order.id]);
  return (
    <div className="order-alert stop-alert" role="alertdialog" aria-modal="true" aria-label={t('stop.title')}>
      <Icon name="alert" />
      <h2>{t('stop.title')}</h2>
      <p className="order-alert-body">{order.body}</p>
      <p className="data">{order.senderName} · {hhmm(order.createdAt)}</p>
      <button autoFocus className="btn" onClick={onAck}>{t('orders.ack')}</button>
    </div>
  );
}
