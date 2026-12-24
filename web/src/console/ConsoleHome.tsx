import { DeleteAccount } from './DeleteAccount';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import type { Game, GameListItem, TerrainSummary } from '@bse/shared';
import { api } from '../api/client';
import { useSession } from '../state/session';
import { useAsync } from '../ui/useAsync';
import { errorMessage } from '../ui/errors';
import { Icon } from '../ui/Icon';
import { ConsoleLayout } from './ConsoleLayout';
import { GameCover } from './cover';

const OTHERS_KEY = 'bse.console.showOthers';

/** Accueil de la console : mes parties en cartes, création (§3.1, D118). */
export function ConsoleHome() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const account = useSession((s) => s.account);
  // Super-admin : ses parties seulement, sauf s'il choisit de voir celles des autres orgas (gardé sur l'appareil).
  const superadmin = account?.role === 'superadmin';
  const [showOthers, setShowOthers] = useState(() => localStorage.getItem(OTHERS_KEY) === '1');
  const games = useAsync(() => api<GameListItem[]>(`/games?scope=${superadmin && showOthers ? 'all' : 'mine'}`), [account?.id, superadmin, showOthers]);
  const terrains = useAsync(() => api<TerrainSummary[]>('/terrains'), [account?.id]);
  const [error, setError] = useState<string | null>(null);
  const fail = (e: unknown) => setError(errorMessage(e, t, i18n.language));

  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const game = await api<Game>('/games', { method: 'POST', body: { name: String(f.get('name') ?? '') } });
      // La partie existe déjà : on le dit si le terrain ne se charge pas, et on l'ouvre quand même.
      if (f.get('terrain')) await api(`/games/${game.id}/terrain`, { method: 'POST', body: { terrainId: f.get('terrain') } }).catch((err) => window.alert(errorMessage(err, t, i18n.language)));
      navigate(`/console/games/${game.id}`);
    } catch (err) {
      fail(err);
    }
  };

  return (
    <ConsoleLayout
      head={
        <>
          <h1>{t('console.games')}</h1>
          {/* Rejouer un fichier exporté, sans la partie (§3.8). */}
          <label className="btn" title={t('replay.fileHint')}>
            <Icon name="play" /> {t('replay.openFile')}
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
        </>
      }
    >
      {error && <p className="error" role="alert">{error}</p>}
      {superadmin && (
        <label className="check">
          <input
            type="checkbox"
            className="switch"
            checked={showOthers}
            onChange={(e) => {
              localStorage.setItem(OTHERS_KEY, e.target.checked ? '1' : '0');
              setShowOthers(e.target.checked);
            }}
          />{' '}
          {t('console.showOthers')}
        </label>
      )}
      <div className="game-cards">
        <form className="panel new-game" onSubmit={create}>
          <h2><Icon name="plus" /> {t('console.newGame')}</h2>
          <div className="field">
            <label htmlFor="game-name">{t('console.gameName')}</label>
            <input id="game-name" name="name" required minLength={2} maxLength={120} />
          </div>
          {!!terrains.data?.length && (
            <div className="field">
              <label htmlFor="game-terrain">{t('console.fromTerrain')}</label>
              <select id="game-terrain" name="terrain" defaultValue="">
                <option value="">{t('console.emptyGame')}</option>
                {terrains.data.map((tr) => <option key={tr.id} value={tr.id}>{tr.name}</option>)}
              </select>
            </div>
          )}
          <button className="btn btn-primary" type="submit">{t('console.create')}</button>
        </form>
        {games.data?.map((g) => (
          <article key={g.id} className="panel game-card">
            <GameCover game={g} onChanged={games.reload} onError={fail} />
            <h2>
              <Link to={`/console/games/${g.id}`}>{g.name}</Link>
              <span className="status-pill" data-status={g.status}>{t(`console.steps.${g.status}`)}</span>
            </h2>
            <p className="dim">
              {[
                g.startsAt && new Date(g.startsAt).toLocaleDateString(i18n.language, { day: 'numeric', month: 'long', year: 'numeric' }),
                g.teamCount !== undefined && t('console.teamCount', { count: g.teamCount }),
                g.playerCount !== undefined && t('console.playerCount', { count: g.playerCount }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <div className="row-actions">
              <Link className={g.status === 'running' ? 'btn btn-primary' : 'btn'} to={`/console/games/${g.id}${g.status === 'running' || g.status === 'paused' ? '#live' : ''}`}>{t('console.openGame')}</Link>
              {/* Une partie a un replay dès qu'elle a commencé ; avant, on y invite. */}
              {g.status === 'draft' || g.status === 'open' ? (
                <Link className="btn" to={`/console/games/${g.id}#invites`}><Icon name="qr" /> {t('console.tabs.invites')}</Link>
              ) : (
                <Link className="btn" to={`/console/games/${g.id}/replay`}><Icon name="play" /> {t('replay.title')}</Link>
              )}
            </div>
          </article>
        ))}
      </div>
      {games.data?.length === 0 && <p className="dim">{t('console.noGames')}</p>}
      <DeleteAccount />
    </ConsoleLayout>
  );
}
