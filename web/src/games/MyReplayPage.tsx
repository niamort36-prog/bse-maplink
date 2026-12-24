import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useParams } from 'react-router';
import type { ReplayFile } from '@bse/shared';
import { Player } from '../replay/ReplayPage';
import type { ReplaySource } from '../replay/useReplay';
import { usePlayerSession } from '../state/playerSession';
import { savedReplay } from './saved';
import '../console/console.css';

/** Replay d'une de mes parties terminées (D128) : la copie de l'appareil si je l'ai gardée, sinon le serveur. */
export function MyReplayPage() {
  const { gameId = '' } = useParams();
  const { t } = useTranslation();
  const game = usePlayerSession((s) => s.past.find((g) => g.profile.game.id === gameId));
  /** undefined : lecture de l'appareil en cours. */
  const [file, setFile] = useState<ReplayFile | null | undefined>(undefined);
  useEffect(() => void savedReplay(gameId).catch(() => null).then(setFile), [gameId]);
  const token = game?.token ?? null;
  const source = useMemo<ReplaySource | null>(() => (file ? { kind: 'file', file } : file === null && token ? { kind: 'mine', token } : null), [file, token]);
  if (!game || (file === null && !token)) return <Navigate to="/games" replace />;
  return (
    <main className="page console my-replay">
      <div className="topbar">
        <h1 style={{ margin: 0 }}>{game.profile.game.name}</h1>
        <Link className="btn" to="/games">{t('common.back')}</Link>
      </div>
      {source ? <Player source={source} /> : <p className="dim">{t('common.loading')}</p>}
    </main>
  );
}
