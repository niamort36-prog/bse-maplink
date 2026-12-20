import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { useSession } from '../state/session';
import { errorMessage } from '../ui/errors';

/**
 * Suppression du compte organisateur depuis l'app (règle Apple 5.1.1(v), D108), confirmée par le mot de
 * passe. Le serveur efface aussi les parties dont le compte est le seul orga.
 */
export function DeleteAccount() {
  const { t, i18n } = useTranslation();
  const signOut = useSession((s) => s.signOut);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.confirm(t('auth.deleteHint'))) return;
    setBusy(true);
    setError(null);
    try {
      await api('/auth/me', { method: 'DELETE', body: { password } });
      window.alert(t('auth.deleted'));
      signOut();
    } catch (err) {
      setError(errorMessage(err, t, i18n.language));
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="fold panel" style={{ marginTop: '1rem' }}>
      <summary>{t('auth.deleteTitle')}</summary>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <p className="hint">{t('auth.deleteHint')}</p>
        <div className="field">
          <label htmlFor="delete-password">{t('auth.deletePassword')}</label>
          <input id="delete-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-danger" type="submit" disabled={busy || !password}>{t('auth.deleteConfirm')}</button>
      </form>
    </details>
  );
}
