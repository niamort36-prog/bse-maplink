import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { INDIVIDUAL_ROLES, QUICK_GAME_HOURS, SANDBOX_DAYS, type AcceptInviteResponse, type PlayerProfile } from '@bse/shared';
import { api, ApiRequestError } from '../api/client';
import { usePlayerSession } from '../state/playerSession';
import { errorMessage } from '../ui/errors';

/**
 * Sortie rapide (D59), depuis la carte libre : on devient commandant d'un
 * groupe à une seule équipe, sans compte, puis on invite ses amis par QR.
 * `sandbox` (D125) : même formulaire, sans indicatif ni rôle, pour ouvrir un plan.
 */
export function QuickGamePanel({ onClose, onCreated, sandbox = false }: { onClose: () => void; onCreated?: () => void; sandbox?: boolean }) {
  const { t, i18n } = useTranslation();
  const join = usePlayerSession((s) => s.join);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const res = await api<AcceptInviteResponse>(sandbox ? '/sandboxes' : '/quick-games', {
        as: 'none',
        method: 'POST',
        body: {
          nickname: String(f.get('nickname') ?? ''),
          ...(sandbox ? {} : { callsign: String(f.get('callsign') ?? '').trim() || null, individualRole: f.get('role') as PlayerProfile['individualRole'] }),
          name: String(f.get('name') ?? '').trim() || undefined,
        },
      });
      if (res.kind === 'player') {
        join(res.token, res.profile);
        onCreated?.();
      }
    } catch (err) {
      setError(sandbox && err instanceof ApiRequestError && err.status === 404 ? t('stance.unsupported') : errorMessage(err, t, i18n.language));
    } finally {
      setBusy(false);
    }
  };

  const title = t(sandbox ? 'sandbox.title' : 'quick.title');
  return (
    <form className={sandbox ? 'panel' : 'player-panel'} role="dialog" aria-label={title} onSubmit={(e) => void submit(e)}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{title}</h2>
        <button type="button" className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      <p className="hint" style={{ marginTop: 0 }}>{sandbox ? t('sandbox.intro', { days: SANDBOX_DAYS }) : t('quick.intro', { hours: QUICK_GAME_HOURS })}</p>
      <div className="field">
        <label htmlFor="quick-nick">{t('join.nickname')}</label>
        <input id="quick-nick" name="nickname" required minLength={2} maxLength={30} autoComplete="nickname" />
      </div>
      {!sandbox && <div className="grid-form">
        <div className="field">
          <label htmlFor="quick-callsign">{t('join.callsign')}</label>
          <input id="quick-callsign" name="callsign" maxLength={20} />
        </div>
        <div className="field">
          <label htmlFor="quick-role">{t('join.role')}</label>
          <select id="quick-role" name="role" defaultValue="leader">
            {INDIVIDUAL_ROLES.map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}
          </select>
        </div>
      </div>}
      <div className="field">
        <label htmlFor="quick-name">{t(sandbox ? 'sandbox.planName' : 'quick.name')}</label>
        <input id="quick-name" name="name" maxLength={60} placeholder={t(sandbox ? 'sandbox.namePlaceholder' : 'quick.namePlaceholder')} />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn btn-primary" type="submit" disabled={busy} style={{ width: '100%' }}>{t(sandbox ? 'sandbox.create' : 'quick.create')}</button>
    </form>
  );
}
