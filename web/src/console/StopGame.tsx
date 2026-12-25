import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Order } from '@bse/shared';
import { api } from '../api/client';
import { OrderAcks } from '../chat/OrderAcks';
import { newId } from '../objects/outbox';
import { hhmm } from '../objects/render';
import { Icon } from '../ui/Icon';

/** Arrêt de jeu (D142), vue live : message à tous les joueurs, partie en pause, suivi des accusés, reprise. */
export function StopGame({ gameId, status, orders, guard, onChanged }: { gameId: string; status: string; orders: readonly Order[]; guard: <T>(fn: () => Promise<T>) => Promise<T | undefined>; onChanged: () => void }) {
  const { t } = useTranslation();
  /** Message en cours d'écriture ; son identifiant reste le même si l'envoi est refait. */
  const [draft, setDraft] = useState<{ id: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (status !== 'running' && status !== 'paused') return null;
  const stop = status === 'paused' ? orders.filter((o) => o.kind === 'stop').at(-1) : undefined;
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await guard(async () => {
      await fn();
      setDraft(null);
      onChanged();
    });
    setBusy(false);
  };

  if (draft) {
    return (
      <form
        className="panel stop-game stack"
        onSubmit={(e) => {
          e.preventDefault();
          void act(() => api(`/games/${gameId}/stop`, { method: 'POST', body: draft }));
        }}
      >
        <label className="field">
          <span>{t('stop.message')}</span>
          <textarea autoFocus rows={2} maxLength={500} required value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
        </label>
        <p className="hint">{t('stop.hint')}</p>
        <div className="row-actions">
          <button type="button" className="btn" onClick={() => setDraft(null)}>{t('common.cancel')}</button>
          <button type="submit" className="btn btn-danger grow" disabled={busy || !draft.body.trim()}><Icon name="alert" /> {t('stop.send')}</button>
        </div>
      </form>
    );
  }
  const open = () => setDraft({ id: newId(), body: t('stop.defaultBody') });
  if (!stop) return <button className="btn btn-danger stop-open" onClick={open}><Icon name="alert" /> {t('stop.title')}</button>;
  return (
    <section className="panel stop-game stack" role="status">
      <div><strong>{t('stop.stopped')}</strong> <span className="data dim">{hhmm(stop.createdAt)}</span></div>
      <div className="chat-body">{stop.body}</div>
      <div><OrderAcks order={stop} /></div>
      <div className="row-actions">
        <button className="btn" onClick={open}>{t('stop.again')}</button>
        <button className="btn btn-primary grow" disabled={busy} onClick={() => void act(() => api(`/games/${gameId}/status`, { method: 'POST', body: { status: 'running' } }))}>{t('stop.resume')}</button>
      </div>
    </section>
  );
}
