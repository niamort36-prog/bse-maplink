import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatActor, Order } from '@bse/shared';
import { hhmm } from '../objects/render';
import { orderTargets } from './model';
import type { ChatState } from './useChat';
import { Icon } from '../ui/Icon';

interface Props {
  chat: ChatState;
  actor: ChatActor;
  /** Équipes que l'on peut viser (l'orga : toutes ; un membre : la sienne). */
  teams: Array<{ id: string; name: string; color: string }>;
  units: Array<{ id: string; parentId: string | null; teamId: string; name: string }>;
  myPosition: [number, number] | null;
  canWrite: boolean;
  onLocate: (lon: number, lat: number) => void;
  onClose?: () => void;
  embedded?: boolean;
}

/** Ordres hiérarchiques (§4.9) : donner un ordre à un nœud de l'arbre, suivre les accusés. */
export function OrdersPanel({ chat, actor, teams, units, myPosition, canWrite, onLocate, onClose, embedded }: Props) {
  const { t } = useTranslation();
  const me = actor.kind === 'member' ? actor.membershipId : null;
  const [teamId, setTeamId] = useState(actor.kind === 'member' ? actor.teamId ?? '' : teams[0]?.id ?? '');
  const targets = useMemo(() => (teamId ? orderTargets(actor, teamId, units) : []), [actor, teamId, units]);
  const [target, setTarget] = useState<string>('');
  const [body, setBody] = useState('');
  const [withPosition, setWithPosition] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const received = chat.orders.filter((o) => o.recipients.some((r) => r.membershipId === me)).reverse();
  const sent = chat.orders.filter((o) => (actor.kind === 'orga' ? true : o.senderMembershipId === me)).reverse();
  const effectiveTarget = targets.some((x) => (x.unitId ?? '') === target) ? target : (targets[0]?.unitId ?? '');

  const submit = () => {
    if (!body.trim() || !teamId || targets.length === 0) return;
    chat.sendOrder({
      teamId,
      unitId: effectiveTarget || null,
      body: body.trim(),
      position: withPosition && myPosition ? { lon: myPosition[0], lat: myPosition[1] } : null,
    });
    setBody('');
    setWithPosition(false);
  };

  const position = (o: Order) =>
    o.position && <button className="link-button" onClick={() => onLocate(o.position!.lon, o.position!.lat)}><Icon name="pin" /> {t('chat.showPosition')}</button>;
  const targetName = (o: Order) => o.unitName ?? (teams.find((x) => x.id === o.teamId)?.name || t('orders.wholeTeam'));

  return (
    <div className={embedded ? 'chat-panel chat-embedded panel' : 'player-panel chat-panel'} role="dialog" aria-label={t('orders.title')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{t('orders.title')}</h2>
        {onClose && <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>}
      </div>

      {canWrite && targets.length > 0 && (
        <form
          className="chat-composer"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="field-grid">
            {actor.kind === 'orga' && (
              <label className="field">
                <span className="field-label">{t('orders.team')}</span>
                <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                  {teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </label>
            )}
            <label className="field">
              <span className="field-label">{t('orders.target')}</span>
              <select value={effectiveTarget} onChange={(e) => setTarget(e.target.value)}>
                {targets.map((x) => <option key={x.unitId ?? ''} value={x.unitId ?? ''}>{x.name ?? t('orders.wholeTeam')}</option>)}
              </select>
            </label>
          </div>
          <div className="chat-input-row">
            {actor.kind === 'member' && (
              <button type="button" className="btn btn-icon" aria-pressed={withPosition} disabled={!myPosition} aria-label={t('chat.attachPosition')} onClick={() => setWithPosition((v) => !v)}><Icon name="pin" /></button>
            )}
            <input className="grow" value={body} maxLength={500} placeholder={t('orders.placeholder')} aria-label={t('orders.placeholder')} onChange={(e) => setBody(e.target.value)} />
            <button className="btn btn-primary" type="submit" disabled={!body.trim()}>{t('orders.give')}</button>
          </div>
          <p className="hint">{t('orders.hint')}</p>
        </form>
      )}

      {received.length > 0 && <h3 className="field-label">{t('orders.received')}</h3>}
      <ul className="rows">
        {received.map((o) => {
          const mine = o.recipients.find((r) => r.membershipId === me);
          return (
            <li key={o.id} className="row order-row">
              <div>
                <strong>{o.senderName}</strong> <span className="data dim">{hhmm(o.createdAt)}</span>
                <div className="chat-body">{o.body}</div>
                {position(o)}
              </div>
              {mine?.ackAt ? (
                <span className="dim">✓ {t('orders.ackedAt', { time: hhmm(mine.ackAt) })}</span>
              ) : (
                <button className="btn btn-primary" onClick={() => void chat.ack(o.id)}>{t('orders.ack')}</button>
              )}
            </li>
          );
        })}
      </ul>

      {sent.length > 0 && <h3 className="field-label">{actor.kind === 'orga' ? t('orders.all') : t('orders.sent')}</h3>}
      <ul className="rows">
        {sent.map((o) => {
          const acked = o.recipients.filter((r) => r.ackAt).length;
          const complete = acked === o.recipients.length;
          return (
            <li key={o.id} className="row order-row" style={{ display: 'block' }}>
              <div>
                <span className="dim">{actor.kind === 'orga' && `${o.senderName} → `}{targetName(o)} · </span>
                <span className="data dim">{hhmm(o.createdAt)}</span>
                <div className="chat-body">{o.body}</div>
                {position(o)}
              </div>
              <button className="link-button" aria-expanded={open === o.id} onClick={() => setOpen(open === o.id ? null : o.id)} style={{ color: complete ? 'var(--ok, #5c5)' : 'var(--gold)' }}>
                {t('orders.acks', { acked, total: o.recipients.length })}
              </button>
              {open === o.id && (
                <ul className="order-recipients">
                  {o.recipients.map((r) => (
                    <li key={r.membershipId}>{r.ackAt ? '✓' : '…'} {r.name} {r.ackAt && <span className="data dim">{hhmm(r.ackAt)}</span>}</li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {received.length === 0 && sent.length === 0 && <p className="dim">{t('orders.empty')}</p>}
    </div>
  );
}
