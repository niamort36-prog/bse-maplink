import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router';
import { API_RESOURCES, type ApiKey, type ApiScope, type Game } from '@bse/shared';
import { api, apiBase } from '../api/client';
import { useSession } from '../state/session';
import { useAsync } from '../ui/useAsync';
import { errorMessage } from '../ui/errors';
import { ConsoleLayout } from './ConsoleLayout';

/**
 * Clés API (§10), réservées au super-admin : une clé par application tierce,
 * avec ses droits, au nom d'un compte orga ; révocable à tout moment.
 */
export function ApiKeysPage() {
  const { t, i18n } = useTranslation();
  const account = useSession((s) => s.account);
  const keys = useAsync(() => api<ApiKey[]>('/admin/api-keys'), []);
  const games = useAsync(() => api<Game[]>('/games'), []);
  const [scopes, setScopes] = useState<Set<ApiScope>>(new Set(['games:read', 'live:read']));
  const [gameId, setGameId] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (account && account.role !== 'superadmin') return <Navigate to="/console" replace />;

  const toggle = (s: ApiScope) =>
    setScopes((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });

  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setError(null);
    try {
      const res = await api<{ apiKey: ApiKey; secret: string }>('/admin/api-keys', {
        method: 'POST',
        body: {
          name: String(form.get('name')),
          ownerEmail: String(form.get('ownerEmail') ?? '').trim() || null,
          scopes: [...scopes],
          gameIds: gameId ? [gameId] : null,
        },
      });
      setSecret(res.secret);
      setCopied(false);
      (e.target as HTMLFormElement).reset();
      keys.reload();
    } catch (err) {
      setError(errorMessage(err, t, i18n.language));
    }
  };

  const revoke = async (k: ApiKey) => {
    if (!confirm(t('apiKeys.confirmRevoke', { name: k.name }))) return;
    try {
      await api(`/admin/api-keys/${k.id}`, { method: 'DELETE' });
      keys.reload();
    } catch (err) {
      setError(errorMessage(err, t, i18n.language));
    }
  };

  const gameName = (id: string) => games.data?.find((g) => g.id === id)?.name ?? id.slice(0, 8);
  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleString(i18n.language) : '—');

  return (
    <ConsoleLayout>
      <p><Link to="/console">← {t('console.games')}</Link></p>
      <h1>{t('apiKeys.title')}</h1>
      <p className="dim">
        {t('apiKeys.intro')}{' '}
        <a href={`${apiBase()}/api/docs`} target="_blank" rel="noreferrer">{t('apiKeys.docs')}</a>
      </p>
      <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', alignItems: 'start' }}>
        <form className="panel" onSubmit={create}>
          <h2>{t('apiKeys.new')}</h2>
          <div className="field">
            <label htmlFor="key-name">{t('apiKeys.name')}</label>
            <input id="key-name" name="name" required maxLength={80} placeholder={t('apiKeys.namePlaceholder')} />
          </div>
          <div className="field">
            <label htmlFor="key-owner">{t('apiKeys.owner')}</label>
            <input id="key-owner" name="ownerEmail" type="email" placeholder={t('apiKeys.ownerPlaceholder')} />
          </div>
          <div className="field">
            <label htmlFor="key-game">{t('apiKeys.game')}</label>
            <select id="key-game" value={gameId} onChange={(e) => setGameId(e.target.value)}>
              <option value="">{t('apiKeys.allGames')}</option>
              {games.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </div>
          <fieldset className="field">
            <legend>{t('apiKeys.scopes')}</legend>
            <table className="scope-table">
              <tbody>
                {API_RESOURCES.map((r) => (
                  <tr key={r}>
                    <th scope="row">{t(`apiKeys.resource.${r}`)}</th>
                    {(['read', 'write'] as const).map((m) => {
                      const s = `${r}:${m}` as ApiScope;
                      if (r === 'export' && m === 'write') return <td key={m} />;
                      return (
                        <td key={m}>
                          <label className="check">
                            <input type="checkbox" checked={scopes.has(s)} onChange={() => toggle(s)} /> {t(`apiKeys.${m}`)}
                          </label>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </fieldset>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn btn-primary" type="submit" disabled={scopes.size === 0}>{t('apiKeys.create')}</button>
        </form>

        <section className="panel">
          <h2>{t('apiKeys.list')}</h2>
          {secret && (
            <div className="notice" role="status">
              <p><strong>{t('apiKeys.secretOnce')}</strong></p>
              <code className="secret">{secret}</code>
              <p>
                <button className="btn" type="button" onClick={() => void navigator.clipboard.writeText(secret).then(() => setCopied(true))}>
                  {copied ? t('invite.copied') : t('apiKeys.copy')}
                </button>{' '}
                <button className="btn" type="button" onClick={() => setSecret(null)}>{t('apiKeys.hide')}</button>
              </p>
            </div>
          )}
          {keys.data?.length === 0 && <p className="dim">{t('apiKeys.none')}</p>}
          <ul className="rows">
            {keys.data?.map((k) => (
              <li key={k.id} className="row" style={{ alignItems: 'flex-start', opacity: k.revokedAt ? 0.55 : 1 }}>
                <div>
                  <strong>{k.name}</strong> <code>{k.prefix}…</code>
                  <div className="dim small">
                    {k.ownerEmail} · {k.gameIds ? k.gameIds.map(gameName).join(', ') : t('apiKeys.allGames')}
                  </div>
                  <div className="small">{k.scopes.join(' · ')}</div>
                  <div className="dim small">
                    {t('apiKeys.lastUsed')} {date(k.lastUsedAt)}
                    {k.revokedAt && ` · ${t('apiKeys.revoked')} ${date(k.revokedAt)}`}
                  </div>
                </div>
                {!k.revokedAt && <button className="btn btn-danger" onClick={() => void revoke(k)}>{t('apiKeys.revoke')}</button>}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </ConsoleLayout>
  );
}
