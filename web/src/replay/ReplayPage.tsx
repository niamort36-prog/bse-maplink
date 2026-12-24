import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useParams } from 'react-router';
import { canTrimReplay, REPLAY_FILE_FORMAT, type ReplayFile, type ReplayTrim } from '@bse/shared';
import { api, apiDownload, ApiRequestError } from '../api/client';
import { GameNav } from '../console/GameNav';
import { ConsoleLayout } from '../console/ConsoleLayout';
import { errorMessage } from '../ui/errors';
import { useReplay, type ReplaySource } from './useReplay';
import { ReplayView } from './ReplayView';

/** Charge la source puis affiche le lecteur. */
export function Player({ source, trim }: { source: ReplaySource; trim?: { editing: boolean; busy: boolean; onEdit: (editing: boolean) => void; onSave: (trim: ReplayTrim | null) => void } }) {
  const { t, i18n } = useTranslation();
  const replay = useReplay(source);
  if (replay.error && !replay.meta) return <p className="error">{errorMessage(replay.error, t, i18n.language)}</p>;
  if (!replay.meta) return <p className="dim">{t('common.loading')}</p>;
  if (replay.meta.members.length === 0 && replay.meta.events.length === 0) return <p className="notice">{t('replay.empty')}</p>;
  return (
    <ReplayView
      meta={replay.meta}
      tracks={replay.tracks}
      version={replay.version}
      loading={replay.loading}
      ensure={replay.ensure}
      ensureAll={replay.ensureAll}
      complete={replay.complete}
      trimming={trim?.editing ? { onSave: trim.onSave, onCancel: () => trim.onEdit(false), busy: trim.busy } : undefined}
      onTrim={trim && !trim.editing && canTrimReplay(replay.meta.game.status) ? () => trim.onEdit(true) : undefined}
    />
  );
}

/** Replay d'une partie depuis le serveur (§3.8). */
export function ReplayPage() {
  const { gameId = '' } = useParams();
  const { t, i18n } = useTranslation();
  // Partie en cours : « actualiser » recharge l'historique jusqu'à maintenant.
  const [generation, setGeneration] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /** Réglage de la découpe (D124) : on relit alors tout l'enregistrement. */
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const saveTrim = async (trim: ReplayTrim | null) => {
    setError(null);
    setBusy(true);
    try {
      await api(`/games/${gameId}/replay/trim`, { method: 'PUT', body: { trim } });
      setEditing(false);
    } catch (err) {
      // Serveur pas encore à jour : la route n'existe pas.
      setError(err instanceof ApiRequestError && err.status === 404 ? t('stance.unsupported') : errorMessage(err, t, i18n.language));
    } finally {
      setBusy(false);
    }
  };

  const download = () => {
    setError(null);
    apiDownload(`/games/${gameId}/replay/export`, 'partie.replay.json').catch((err) => setError(errorMessage(err, t, i18n.language)));
  };

  return (
    <ConsoleLayout
      nav={<GameNav gameId={gameId} current="replay" />}
      head={
        <>
          <h1>{t('replay.title')}</h1>
          <div className="row-actions">
            <button className="btn" onClick={() => setGeneration((g) => g + 1)}>{t('replay.refresh')}</button>
            <button className="btn" onClick={download}>{t('replay.export')}</button>
            <Link className="btn" to="/console/replay">{t('replay.openFile')}</Link>
          </div>
        </>
      }
    >
      {error && <p className="error" role="alert">{error}</p>}
      <Player key={`${generation}-${editing}`} source={{ kind: 'api', gameId, full: editing }} trim={{ editing, busy, onEdit: setEditing, onSave: (x) => void saveTrim(x) }} />
    </ConsoleLayout>
  );
}

/** Replay d'un fichier exporté (§3.8 : réimporter, archiver) : rien ne part au serveur. */
export function ReplayFilePage() {
  const { t } = useTranslation();
  const [file, setFile] = useState<ReplayFile | null>(null);
  const [error, setError] = useState<string | null>(null);

  const open = async (f: File) => {
    setError(null);
    try {
      const data = JSON.parse(await f.text()) as Partial<ReplayFile>;
      if (data.format !== REPLAY_FILE_FORMAT || data.version !== 1 || !data.meta || !data.tracks) throw new Error('format');
      setFile(data as ReplayFile);
    } catch {
      setError(t('replay.badFile'));
    }
  };

  // Fichier choisi depuis l'accueil de la console : ouvert d'emblée.
  const initial = (useLocation().state as { file?: File } | null)?.file;
  useEffect(() => {
    if (initial) void open(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);

  return (
    <ConsoleLayout
      head={
        <>
          <h1>{file ? `${t('replay.title')} — ${file.meta.game.name}` : t('replay.fileTitle')}</h1>
          <label className="btn">
            {t('replay.openFile')}
            <input type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files?.[0] && void open(e.target.files[0])} />
          </label>
        </>
      }
    >
      {error && <p className="error" role="alert">{error}</p>}
      {!file && <p className="dim">{t('replay.fileHint')}</p>}
      {file && <Player key={file.exportedAt + file.meta.game.id} source={{ kind: 'file', file }} />}
    </ConsoleLayout>
  );
}
