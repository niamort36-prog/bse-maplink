import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router';
import type { SessionResponse } from '@bse/shared';
import { api } from '../api/client';
import { useSession } from '../state/session';
import { errorMessage } from '../ui/errors';

export function LoginPage({ mode }: { mode: 'login' | 'register' }) {
  const { t, i18n } = useTranslation();
  const { token, signIn } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (token) return <Navigate to="/console" replace />;

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const body = Object.fromEntries(form.entries());
      const res = await api<SessionResponse>(mode === 'login' ? '/auth/login' : '/auth/register', { method: 'POST', body });
      signIn(res.token, res.account);
    } catch (err) {
      setError(errorMessage(err, t, i18n.language));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="page" style={{ maxWidth: 480 }}>
      <div className="topbar">
        <Link className="brand" to="/">BSE <small>MapLink</small></Link>
      </div>
      <h1>{mode === 'login' ? t('auth.login') : t('auth.register')}</h1>
      <form className="panel" onSubmit={submit}>
        {mode === 'register' && (
          <div className="field">
            <label htmlFor="displayName">{t('auth.displayName')}</label>
            <input id="displayName" name="displayName" required minLength={2} maxLength={60} autoComplete="nickname" />
          </div>
        )}
        <div className="field">
          <label htmlFor="email">{t('auth.email')}</label>
          <input id="email" name="email" type="email" required autoComplete="email" />
        </div>
        <div className="field">
          <label htmlFor="password">{t('auth.password')}</label>
          <input
            id="password"
            name="password"
            type="password"
            required
            minLength={mode === 'register' ? 10 : 1}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          />
          {mode === 'register' && <span className="hint">{t('auth.passwordHint')}</span>}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy} style={{ width: '100%' }}>
          {mode === 'login' ? t('auth.submitLogin') : t('auth.submitRegister')}
        </button>
        <p style={{ marginTop: '1rem' }}>
          <Link to={mode === 'login' ? '/console/register' : '/console/login'}>
            {mode === 'login' ? t('auth.toRegister') : t('auth.toLogin')}
          </Link>
        </p>
        {mode === 'login' && <p><Link to="/console/forgot">{t('auth.forgot')}</Link></p>}
      </form>
    </main>
  );
}
