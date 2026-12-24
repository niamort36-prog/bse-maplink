import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PLAN_MAX_OBJECTS, planOf, SANDBOX_RIGHTS, type LiveMember, type MapObject, type Plan, type SandboxRight } from '@bse/shared';
import { api, ApiRequestError } from '../api/client';
import { safeFileName, saveFile } from '../platform/files';
import { errorMessage } from '../ui/errors';
import { Icon } from '../ui/Icon';
import { dropPlan, keepPlan, parsePlan, PLANS_MAX, readPlans } from './plans';

interface Props {
  name: string;
  /** Celui qui a ouvert le sandbox : il invite, règle les autorisations, remplace la carte. */
  host: boolean;
  blocked: readonly string[];
  members: readonly LiveMember[];
  objects: readonly MapObject[];
  /** Invitation par lien ou QR ; absent dans le sandbox d'une partie (D126), où l'on choisit dans l'ORBAT. */
  onInvite?: () => void;
  picker?: ReactNode;
  onReturn?: () => void;
  /** Absent tant que la carte n'est pas chargée. */
  onPrint?: () => void;
  onShow: (plan: Pick<Plan, 'objects'>) => void;
  onClose: () => void;
}

/** Fenêtre du sandbox (D125) : participants, autorisations, plans gardés, exportés et chargés. */
export function SandboxPanel({ name, host, blocked, members, objects, onInvite, picker, onReturn, onPrint, onShow, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const file = useRef<HTMLInputElement>(null);
  const [plans, setPlans] = useState(readPlans);
  const [opened, setOpened] = useState<Plan | null>(null);
  const [planName, setPlanName] = useState(name);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<{ text: string; bad?: boolean } | null>(null);

  const fail = (err: unknown) => setInfo({ bad: true, text: err instanceof ApiRequestError && err.code === 'NETWORK' ? t('sandbox.needNetwork') : errorMessage(err, t, i18n.language) });

  // Choix affiché tout de suite : deux touches rapides ne s'écrasent pas. Le serveur confirme par `blocked`.
  const [off, setOff] = useState(blocked);
  useEffect(() => setOff(blocked), [blocked]);
  const setRight = (r: SandboxRight) => {
    const next = SANDBOX_RIGHTS.filter((x) => (x === r ? !off.includes(x) : off.includes(x)));
    setInfo(null);
    setOff(next);
    api('/me/sandbox/rights', { as: 'player', method: 'PUT', body: { blocked: next } }).catch((err: unknown) => {
      setOff(blocked);
      fail(err);
    });
  };

  const current = () => planOf(planName.trim() || name, objects, new Date().toISOString());
  const plan = current();
  const photos = objects.filter((o) => o.kind === 'photo').length;
  const savable = plan.objects.length > 0 && plan.objects.length <= PLAN_MAX_OBJECTS;
  const saved = (text: string) => setInfo({ text: photos ? `${text} ${t('sandbox.photosLeft', { count: photos })}` : text });

  const keep = () => {
    const p = current();
    if (plans.some((x) => x.name === p.name) && !confirm(t('sandbox.overwrite', { name: p.name }))) return;
    const res = keepPlan(p);
    setPlans(readPlans());
    if (res === 'ok') saved(t('sandbox.kept', { name: p.name }));
    else setInfo({ bad: true, text: t(res === 'full' ? 'sandbox.memoryFull' : 'sandbox.memoryFailed', { max: PLANS_MAX }) });
  };

  const exportFile = async (p: Plan) => {
    // Un plan gardé porte un identifiant local : il ne sort pas de l'appareil.
    const { format, version, name: n, savedAt, objects: list } = p;
    const ok = await saveFile(new Blob([JSON.stringify({ format, version, name: n, savedAt, objects: list })], { type: 'application/json' }), `${safeFileName(`Plan ${n}`, 'Plan')}.json`);
    if (!ok) setInfo({ bad: true, text: t('sandbox.exportFailed') });
    else if (p === plan) saved(t('sandbox.exported'));
  };

  const read = async (f: File | undefined) => {
    if (!f) return;
    const p = parsePlan(await f.text().catch(() => ''));
    setOpened(p);
    setInfo(p ? null : { bad: true, text: t('sandbox.badFile') });
  };

  const load = async (p: Plan, replace: boolean) => {
    if (replace && objects.length > 0 && !confirm(t('sandbox.replaceConfirm'))) return;
    setBusy(true);
    setInfo(null);
    try {
      const res = await api<{ created: number; skipped: number }>('/me/sandbox/plan', { as: 'player', method: 'POST', body: { objects: p.objects, replace } });
      setInfo({ bad: res.created === 0, text: t('sandbox.loaded', { count: res.created }) + (res.skipped ? ` ${t('sandbox.skipped', { count: res.skipped })}` : '') });
      // Des refus à lire : la fenêtre reste ouverte.
      if (res.created && !res.skipped) onShow(p);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const row = (p: Plan, id?: string) => (
    <li className="row" key={id ?? 'file'}>
      <div>
        <strong>{p.name}</strong>
        <div className="dim">{new Date(p.savedAt).toLocaleDateString(i18n.language)} · {t('sandbox.count', { count: p.objects.length })}</div>
      </div>
      <div className="row-actions">
        <button className="btn btn-primary" disabled={busy} onClick={() => void load(p, false)}>{t('sandbox.add')}</button>
        {host && <button className="btn" disabled={busy} onClick={() => void load(p, true)}>{t('sandbox.replace')}</button>}
        {id && <button className="btn btn-icon" aria-label={t('sandbox.export')} title={t('sandbox.export')} onClick={() => void exportFile(p)}><Icon name="download" /></button>}
        {id && (
          <button
            className="btn btn-icon"
            aria-label={t('sandbox.forget')}
            title={t('sandbox.forget')}
            onClick={() => {
              if (!confirm(t('sandbox.forgetConfirm', { name: p.name }))) return;
              dropPlan(id);
              setPlans(readPlans());
            }}
          >
            <Icon name="trash" />
          </button>
        )}
      </div>
    </li>
  );

  return (
    <div className="player-panel" role="dialog" aria-label={t('sandbox.title')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{name}</h2>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      {info && <p className={info.bad ? 'error' : 'hint'} role={info.bad ? 'alert' : 'status'}>{info.text}</p>}

      <div className="row-actions">
        {onReturn && <button className="btn btn-primary" onClick={onReturn}>{t('sandbox.return')}</button>}
        {host && onInvite && <button className="btn btn-primary" onClick={onInvite}><Icon name="qr" /> {t('player.invite')}</button>}
        <button className="btn" disabled={plan.objects.length === 0} onClick={() => onShow(plan)}><Icon name="eye" /> {t('sandbox.see')}</button>
        <button className="btn" disabled={!onPrint} onClick={onPrint}><Icon name="grid" /> {t('print.open')}</button>
      </div>
      {host && picker && (
        <details className="fold">
          <summary>{t('sandbox.inviteOrbat')}</summary>
          {picker}
        </details>
      )}
      <details className="fold">
        <summary>{t('sandbox.people', { count: members.length })}</summary>
        <ul className="rows">
          {members.map((m) => (
            <li className="row" key={m.membershipId}>
              <strong>{m.callsign || m.nickname}</strong>
              <span className="dim">{t(m.online ? 'sandbox.online' : 'sandbox.offline')}</span>
            </li>
          ))}
        </ul>
      </details>

      {host ? (
        <details className="fold">
          <summary>{t('sandbox.rightsTitle')}</summary>
          <p className="hint" style={{ marginTop: 0 }}>{t('sandbox.rightsHint')}</p>
          <div className="choice-row">
            {SANDBOX_RIGHTS.map((r) => (
              <button key={r} className="btn choice" role="switch" aria-checked={!off.includes(r)} onClick={() => setRight(r)}>{t(`sandbox.rights.${r}`)}</button>
            ))}
          </div>
        </details>
      ) : (
        blocked.length > 0 && <p className="hint">{t('sandbox.blocked', { list: SANDBOX_RIGHTS.filter((r) => blocked.includes(r)).map((r) => t(`sandbox.rights.${r}`)).join(', ') })}</p>
      )}

      {(host || !blocked.includes('plans')) && (
        <details className="fold" open>
          <summary>{t('sandbox.plans')}</summary>
          <div className="field">
            <label htmlFor="plan-name">{t('sandbox.planName')}</label>
            <input id="plan-name" value={planName} maxLength={60} onChange={(e) => setPlanName(e.target.value)} />
          </div>
          <div className="row-actions">
            <button className="btn btn-primary" disabled={!savable} onClick={keep}>{t('sandbox.keep')}</button>
            <button className="btn" disabled={!savable} onClick={() => void exportFile(plan)}><Icon name="download" /> {t('sandbox.export')}</button>
            <button className="btn" onClick={() => file.current?.click()}>{t('sandbox.openFile')}</button>
          </div>
          <p className="hint">{plan.objects.length > PLAN_MAX_OBJECTS ? t('sandbox.tooBig', { max: PLAN_MAX_OBJECTS }) : t('sandbox.plansHint', { max: PLANS_MAX })}</p>
          <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ''; }} />
          <ul className="rows">
            {opened && row(opened)}
            {plans.map((p) => row(p, p.id))}
          </ul>
        </details>
      )}
    </div>
  );
}
