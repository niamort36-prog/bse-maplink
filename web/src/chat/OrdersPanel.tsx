import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Order } from '@bse/shared';
import { hhmm } from '../objects/render';
import { orderTargets } from './model';
import { OrderAcks } from './OrderAcks';
import type { ChatState } from './useChat';
import { Icon } from '../ui/Icon';

interface Props {
  chat: ChatState;
  teams: Array<{ id: string; name: string; color: string }>;
  units: Array<{ id: string; parentId: string | null; teamId: string; name: string }>;
  canWrite: boolean;
  onLocate: (lon: number, lat: number) => void;
}

/** Ordres vus de la console (§4.9) : en donner à un nœud de l'arbre, suivre tous les accusés. Les joueurs passent par le chat (D122). */
export function OrdersPanel({ chat, teams, units, canWrite, onLocate }: Props) {
  const { t } = useTranslation();
  const [teamId, setTeamId] = useState(teams[0]?.id ?? '');
  const targets = useMemo(() => (teamId ? orderTargets({ kind: 'orga' }, teamId, units) : []), [teamId, units]);
  const [target, setTarget] = useState<string>('');
  const [body, setBody] = useState('');
  const effectiveTarget = targets.some((x) => (x.unitId ?? '') === target) ? target : (targets[0]?.unitId ?? '');

  const submit = () => {
    if (!body.trim() || !teamId || targets.length === 0) return;
    chat.sendOrder({ teamId, unitId: effectiveTarget || null, body: body.trim(), position: null });
    setBody('');
  };

  const targetName = (o: Order) =>
    o.kind === 'stop' || o.kind === 'stopEnded'
      ? t('stop.everyone')
      : o.channel === 'dm'
      ? o.recipients[0]?.name
      : `${teams.find((x) => x.id === o.teamId)?.name ?? ''} · ${o.unitName ?? (o.channel === 'command' ? t('chat.channel.command') : t('orders.wholeTeam'))}`;

  return (
    <div className="chat-panel chat-embedded panel" role="dialog" aria-label={t('orders.title')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{t('orders.title')}</h2>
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
            <label className="field">
              <span className="field-label">{t('orders.team')}</span>
              <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                {teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">{t('orders.target')}</span>
              <select value={effectiveTarget} onChange={(e) => setTarget(e.target.value)}>
                {targets.map((x) => <option key={x.unitId ?? ''} value={x.unitId ?? ''}>{x.name ?? t('orders.wholeTeam')}</option>)}
              </select>
            </label>
          </div>
          <div className="chat-input-row">
            <input className="grow" value={body} maxLength={500} placeholder={t('orders.placeholder')} aria-label={t('orders.placeholder')} onChange={(e) => setBody(e.target.value)} />
            <button className="btn btn-primary" type="submit" disabled={!body.trim()}>{t('orders.give')}</button>
          </div>
          <p className="hint">{t('orders.hint')}</p>
        </form>
      )}

      {chat.orders.length > 0 && <h3 className="field-label">{t('orders.all')}</h3>}
      <ul className="rows">
        {[...chat.orders].reverse().map((o) => (
          <li key={o.id} className="row order-row" style={{ display: 'block' }}>
            <div>
              <span className="dim">{o.senderName} → {targetName(o)} · </span>
              <span className="data dim">{hhmm(o.createdAt)}</span>
              <div className="chat-body">{o.body}</div>
              {o.position && <button className="link-button" onClick={() => onLocate(o.position!.lon, o.position!.lat)}><Icon name="pin" /> {t('chat.showPosition')}</button>}
            </div>
            <OrderAcks order={o} />
          </li>
        ))}
      </ul>
      {chat.orders.length === 0 && <p className="dim">{t('orders.empty')}</p>}
    </div>
  );
}
