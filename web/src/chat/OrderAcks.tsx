import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Order } from '@bse/shared';
import { hhmm } from '../objects/render';

/** « 3/5 reçus » : touché, le détail de qui a accusé réception (§4.9). */
export function OrderAcks({ order }: { order: Order }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const acked = order.recipients.filter((r) => r.ackAt).length;
  return (
    <>
      <button className="link-button" aria-expanded={open} onClick={() => setOpen(!open)} style={{ color: acked === order.recipients.length ? 'var(--ok, #5c5)' : 'var(--gold)' }}>
        {t('orders.acks', { acked, total: order.recipients.length })}
      </button>
      {open && (
        <ul className="order-recipients">
          {order.recipients.map((r) => (
            <li key={r.membershipId}>{r.ackAt ? '✓' : '…'} {r.name} {r.ackAt && <span className="data dim">{hhmm(r.ackAt)}</span>}</li>
          ))}
        </ul>
      )}
    </>
  );
}
