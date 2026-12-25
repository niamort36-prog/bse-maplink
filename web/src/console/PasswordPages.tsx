import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import { api } from '../api/client';
import { useSession } from '../state/session';
import { errorMessage } from '../ui/errors';

/** Un seul champ, un envoi, puis un message : les deux pages du mot de passe oublié (D141). */
function OneFieldPage({ title, hint, done, submit, label, field, onSubmit, missing }: {
  title: string;
  hint?: string;
  done: string;
  submit: string;
  label: string;
  field: 'email' | 'password';
  onSubmit: (value: string) => Promise<unknown>;
  /** Rien à envoyer : le message à la place du formulaire. */
  missing?: string | false;
}) {
  const { t, i18n } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const value = String(new FormData(e.currentTarget).get(field));
    setBusy(true);
    setError(null);
    try {
      await onSubmit(value);
      setSent(true);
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
      <h1>{title}</h1>
      <form className="panel" onSubmit={send}>
        {sent ? (
          <p role="status">{done}</p>
        ) : missing ? (
          <p className="error" role="alert">{missing}</p>
        ) : (
          <>
            {hint && <p>{hint}</p>}
            <div className="field">
              <label htmlFor={field}>{label}</label>
              <input id={field} name={field} type={field} required minLength={field === 'password' ? 10 : undefined} autoComplete={field === 'password' ? 'new-password' : 'email'} />
              {field === 'password' && <span className="hint">{t('auth.passwordHint')}</span>}
            </div>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn btn-primary" type="submit" disabled={busy} style={{ width: '100%' }}>{submit}</button>
          </>
        )}
        <p style={{ marginTop: '1rem' }}>
          <Link to="/console/login">{t('auth.submitLogin')}</Link>
          {(missing || (error && field === 'password')) && <> · <Link to="/console/forgot">{t('auth.forgotSend')}</Link></>}
        </p>
      </form>
    </main>
  );
}

export function ForgotPasswordPage() {
  const { t } = useTranslation();
  return (
    <OneFieldPage
      title={t('auth.forgot')}
      hint={t('auth.forgotHint')}
      done={t('auth.forgotSent')}
      submit={t('auth.forgotSend')}
      label={t('auth.email')}
      field="email"
      onSubmit={(email) => api('/auth/forgot-password', { method: 'POST', body: { email } })}
    />
  );
}

/** Page du lien reçu : le jeton est après « # », il n'est envoyé qu'à l'API. */
export function ResetPasswordPage() {
  const { t } = useTranslation();
  const token = useLocation().hash.slice(1);
  const signOut = useSession((s) => s.signOut);
  return (
    <OneFieldPage
      title={t('auth.reset')}
      done={t('auth.resetDone')}
      submit={t('auth.resetSubmit')}
      label={t('auth.reset')}
      field="password"
      missing={!token && t('auth.resetNoToken')}
      onSubmit={async (password) => {
        await api('/auth/reset-password', { method: 'POST', body: { token, password } });
        // Une session ouverte ici vient d'être révoquée avec les autres.
        signOut();
      }}
    />
  );
}
