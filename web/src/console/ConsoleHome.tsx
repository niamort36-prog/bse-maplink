import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import type { Game } from '@bse/shared';
import { api } from '../api/client';
import { useSession } from '../state/session';
import { useAsync } from '../ui/useAsync';
import { errorMessage } from '../ui/errors';
import { ConsoleLayout } from './ConsoleLayout';

/** Accueil de la console : mes parties, création (§3.1). */
export function ConsoleHome() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const account = useSession((s) => s.account);
  const games = useAsync(() => api<Game[]>('/games'), [account?.id]);
  const [error, setError] = useState<string | null>(null);

  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name') ?? '');
    try {
      const game = await api<Game>('/games', { method: 'POST', body: { name } });
      navigate(`/console/games/${game.id}`);
    } catch (err) {
      setError(errorMessage(err, t, i18n.language));
    }
  };

  return (
    <ConsoleLayout>
      <h1>{t('console.welcome', { name: account?.displayName ?? '' })}</h1>
      <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
        <section className="panel">
          <h2>{t('console.games')}</h2>
          {games.data?.length === 0 && <p className="dim">{t('console.noGames')}</p>}
          <ul className="rows">
            {games.data?.map((g) => (
              <li key={g.id} className="row">
                <Link to={`/console/games/${g.id}`}><strong>{g.name}</strong></Link>
                <span className="status-pill">{t(`status.${g.status}`)}</span>
              </li>
            ))}
          </ul>
        </section>
        <form className="panel" onSubmit={create}>
          <h2>{t('console.newGame')}</h2>
          <div className="field">
            <label htmlFor="game-name">{t('console.gameName')}</label>
            <input id="game-name" name="name" required minLength={2} maxLength={120} />
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn btn-primary" type="submit">{t('console.create')}</button>
        </form>
      </div>
    </ConsoleLayout>
  );
}
