import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { importable, sandboxAllowedIn } from '@bse/shared';
import type { ShownObject } from '../objects/outbox';
import { usePlayerSession } from '../state/playerSession';
import { Icon } from '../ui/Icon';
import type { WaitingGame } from './useWaitingGame';

const SCOPES = ['team', 'unit', 'self'] as const;

/** Retour à la partie (D126) : on coche ce qui passe du sandbox dans la partie. */
export function ImportPanel({ objects, game, onShow, onClose }: { objects: readonly ShownObject[]; game: WaitingGame; onShow: (o: ShownObject) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const open = usePlayerSession((s) => s.open);
  const back = () => open(game.slot?.profile.game.id ?? null);
  const inGame = game.objects.objects;
  const items = useMemo(() => importable(objects, inGame), [objects, inGame]);
  const [picked, setPicked] = useState<string[]>([]);
  const [scope, setScope] = useState<(typeof SCOPES)[number]>('team');
  const status = game.live.snapshot?.gameStatus ?? game.slot?.profile.game.status;
  const refused = !sandboxAllowedIn(status) ? 'sandbox.importClosed' : game.live.snapshot?.disabledFeatures?.includes('markers') ? 'sandbox.importOff' : null;
  const fresh = items.filter((i) => !i.already).map((i) => i.object.id);
  const chosen = refused ? [] : items.filter((i) => !i.already && picked.includes(i.object.id));
  const toggle = (id: string) => setPicked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));

  const go = () => {
    // Par la file d'attente de la partie : hors réseau, les éléments partiront plus tard.
    for (const { object: o } of chosen) {
      game.objects.create({ kind: o.kind, geometry: o.geometry, style: o.style, label: o.label, comment: o.comment, shareScope: scope });
    }
    back();
  };

  return (
    <div className="player-panel" role="dialog" aria-label={t('sandbox.importTitle')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{t('sandbox.importTitle')}</h2>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      <p className="hint" style={{ marginTop: 0 }}>{t(refused ?? (items.length ? 'sandbox.importHint' : 'sandbox.importEmpty'))}</p>
      {!refused && items.length > 0 && (
        <>
          <div className="row-actions">
            <button className="btn" disabled={!fresh.length} onClick={() => setPicked(chosen.length === fresh.length ? [] : fresh)}>{t(fresh.length && chosen.length === fresh.length ? 'sandbox.none' : 'sandbox.all')}</button>
            <select aria-label={t('objects.share')} value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
              {SCOPES.filter((s) => s !== 'unit' || game.slot?.profile.unit).map((s) => <option key={s} value={s}>{t(`objects.scope.${s}`)}</option>)}
            </select>
          </div>
          <ul className="rows import-list">
            {items.map(({ object: o, already }) => (
              <li className="row" key={o.id}>
                <label className="check">
                  <input type="checkbox" checked={already || picked.includes(o.id)} disabled={already} onChange={() => toggle(o.id)} />
                  <span>
                    <strong>{o.label || t(`objects.kind.${o.kind}`)}</strong>
                    <span className="dim"> {o.label ? `${t(`objects.kind.${o.kind}`)} · ` : ''}{o.ownerName}{already ? ` · ${t('sandbox.already')}` : ''}</span>
                  </span>
                </label>
                <button className="btn btn-icon" aria-label={t('missions.showOnMap')} title={t('missions.showOnMap')} onClick={() => onShow(o)}><Icon name="eye" /></button>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="row-actions import-go">
        {chosen.length > 0 && <button className="btn btn-primary" onClick={go}>{t('sandbox.importGo', { count: chosen.length })}</button>}
        <button className={`btn${chosen.length ? '' : ' btn-primary'}`} onClick={() => back()}>{t(items.length && !refused ? 'sandbox.returnOnly' : 'sandbox.return')}</button>
      </div>
    </div>
  );
}
