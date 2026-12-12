import { useTranslation } from 'react-i18next';
import type { Order } from '@bse/shared';
import { hhmm } from '../objects/render';
import { Icon } from '../ui/Icon';

/** Un ordre reçu s'affiche par-dessus la carte jusqu'à l'accusé de réception (§4.9). */
export function OrderAlert({ order, more, onAck, onLocate }: { order: Order; more: number; onAck: () => void; onLocate: (lon: number, lat: number) => void }) {
  const { t } = useTranslation();
  return (
    <div className="order-alert" role="alertdialog" aria-label={t('orders.incoming')}>
      <div className="field-label" style={{ color: 'var(--gold)' }}>
        ⚑ {t('orders.incoming')} — {order.senderName} <span className="data">{hhmm(order.createdAt)}</span>
        {more > 0 && <span className="dim"> (+{more})</span>}
      </div>
      <p className="order-alert-body">{order.body}</p>
      <div className="row-actions">
        {order.position && <button className="btn" onClick={() => onLocate(order.position!.lon, order.position!.lat)}><Icon name="pin" /> {t('chat.showPosition')}</button>}
        <button className="btn btn-primary grow" onClick={onAck}>{t('orders.ack')}</button>
      </div>
    </div>
  );
}
