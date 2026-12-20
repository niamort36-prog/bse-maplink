import { DeleteAccount } from './DeleteAccount';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import type { Game } from '@bse/shared';
import { api } from '../api/client';
import { useSession } from '../state/session';
import { useAsync } from '../ui/useAsync';
import { errorMessage } from '../ui/errors';
import { ConsoleLayout } from './ConsoleLayout';

const OTHERS_KEY = 'bse.console.showOthers';

/** Accueil de la console : mes parties, création (§3.1). */
export function ConsoleHome() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const account = useSession((s) => s.account);
  // Super-admin : ses parties seulement, sauf s'il choisit de voir celles des autres orgas (gardé sur l'appareil).
  const superadmin = account?.role === 'superadmin';
  const [showOthers, setShowOthers] = useState(() => localStorage.getItem(OTHERS_KEY) === '1');
  const games = useAsync(() => api<Game[]>(`/games?scope=${superadmin && showOthers ? 'all' : 'mine'}`), [account?.id, superadmin, showOthers]);
  const [error, setError] = useState<string | null>(null);
  // Une partie a un replay dès qu'elle a commencé.
  const replayable = (games.data ?? []).filter((g) => g.status !== 'draft' && g.status !== 'open');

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
          {superadmin && (
            <label className="check" style={{ marginBottom: '0.5rem' }}>
              <input
                type="checkbox"
                checked={showOthers}
                onChange={(e) => {
                  localStorage.setItem(OTHERS_KEY, e.target.checked ? '1' : '0');
                  setShowOthers(e.target.checked);
                }}
              />{' '}
              {t('console.showOthers')}
            </label>
          )}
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
        {/* Replays sans passer par la page de la partie : parties jouées, ou fichier exporté (§3.8). */}
        <section className="panel">
          <h2>{t('replay.homeTitle')}</h2>
          {replayable.length === 0 && <p className="dim">{t('replay.homeNone')}</p>}
          <ul className="rows">
            {replayable.map((g) => (
              <li key={g.id} className="row">
                <span><strong>{g.name}</strong> <span className="dim">{t(`status.${g.status}`)}</span></span>
                <Link className="btn" to={`/console/games/${g.id}/replay`}>{t('replay.open')}</Link>
              </li>
            ))}
          </ul>
          <label className="btn" style={{ marginTop: '0.75rem' }}>
            {t('replay.openFile')}
            <input
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) navigate('/console/replay', { state: { file: f } });
              }}
            />
          </label>
          <p className="dim">{t('replay.fileHint')}</p>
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
      <DeleteAccount />
    </ConsoleLayout>
  );
}
