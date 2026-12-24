import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { canTrimReplay } from '@bse/shared';
import { ApiRequestError } from '../api/client';
import { saveFile } from '../platform/files';
import { MAX_OPEN, slotsOf, usePlayerSession, type PastGame, type Slot } from '../state/playerSession';
import { errorMessage } from '../ui/errors';
import { Icon } from '../ui/Icon';
import { useClock } from '../ui/useClock';
import { remaining } from './remaining';
import { deleteReplay, exportPast, importPast, saveReplay } from './saved';
import { logout, refreshGames } from './sessions';

/** Mes informations dans la partie : ce qui reste quand elle est effacée. */
function Me({ profile: p }: { profile: Slot['profile'] }) {
  const { t } = useTranslation();
  const facts = [p.callsign ? `${p.nickname} [${p.callsign}]` : p.nickname, p.team?.name, p.unit?.name, p.rankLabel, t(`roles.${p.individualRole}`)];
  return <div className="dim small">{facts.filter(Boolean).join(' · ')}</div>;
}

/** Parties ou sandbox ouverts sur l'appareil : y revenir, ou les quitter. */
export function OpenList({ sandbox }: { sandbox: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const session = usePlayerSession();
  const list = slotsOf(session).filter((s) => !!s.profile.game.sandbox === sandbox);
  const quit = async ({ token, profile }: Slot) => {
    if (!confirm(t(sandbox ? 'sandbox.leaveConfirm' : 'join.leaveConfirm'))) return;
    await logout(profile, token);
    session.close(profile.game.id);
  };
  if (!list.length) return <p className="hint">{t('games.none')}</p>;
  return (
    <ul className="rows">
      {list.map((s) => (
        <li className="row games-row" key={s.profile.game.id}>
          <div><strong>{s.profile.game.name}</strong><Me profile={s.profile} /></div>
          <div className="row-actions">
            <button className="btn btn-primary" onClick={() => {
              session.open(s.profile.game.id);
              navigate('/app');
            }}>{t('sandbox.enter')}</button>
            <button className="btn" onClick={() => void quit(s)}>{t('games.quit')}</button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function PastRow({ game: g, now, onError }: { game: PastGame; now: number; onError: (err: unknown) => void }) {
  const { t, i18n } = useTranslation();
  const { setPast, removePast } = usePlayerSession();
  const [busy, setBusy] = useState(false);
  const id = g.profile.game.id;
  const over = canTrimReplay(g.profile.game.status);
  const left = g.purgeAt ? remaining(g.purgeAt, now) : null;
  const online = !!g.token && !(g.purgeAt && !left);

  const save = async () => {
    setBusy(true);
    try {
      await saveReplay(id, g.token!);
      setPast(id, { saved: true });
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!confirm(t('games.removeConfirm', { name: g.profile.game.name }))) return;
    await deleteReplay(id).catch(() => undefined);
    removePast(id);
  };

  const state = !online ? (g.saved ? 'games.erasedSaved' : 'games.erased') : !over ? 'games.stillRunning' : left ? `games.left.${left.unit}` : null;
  return (
    <li className="row games-row">
      <div>
        <strong>{g.profile.game.name}</strong>
        {g.endedAt && <span className="dim small"> · {new Date(g.endedAt).toLocaleDateString(i18n.language, { day: 'numeric', month: 'long', year: 'numeric' })}</span>}
        <Me profile={g.profile} />
        {state && <div className={online && over && !g.saved ? 'small games-left' : 'dim small'}>{t(state, { ...left })}</div>}
        {online && g.saved && <div className="dim small">{t('games.saved')}</div>}
      </div>
      <div className="row-actions">
        {((online && over) || g.saved) && <Link className="btn btn-primary" to={`/games/${id}`}><Icon name="play" /> {t('games.watch')}</Link>}
        {online && over && !g.saved && <button className="btn" disabled={busy} onClick={() => void save()}><Icon name="download" /> {t(busy ? 'common.loading' : 'games.save')}</button>}
        <button className="btn btn-icon" onClick={() => void remove()} aria-label={t('games.remove')} title={t('games.remove')}><Icon name="trash" /></button>
      </div>
    </li>
  );
}

/** Accueil → « Mes parties » (D128) : celles où je suis connecté, et celles qui sont finies avec leur replay. */
export function GamesPage() {
  const { t, i18n } = useTranslation();
  const past = usePlayerSession((s) => s.past);
  const now = useClock(past.some((g) => g.purgeAt));
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  useEffect(() => void refreshGames(), []);
  const fail = (err: unknown) => setMessage({ bad: true, text: err instanceof ApiRequestError && err.status === 404 ? t('stance.unsupported') : errorMessage(err, t, i18n.language) });

  const open = async (file: File) => {
    try {
      const list = await importPast(await file.text());
      const { addPast, setPast } = usePlayerSession.getState();
      addPast(list);
      for (const g of list) if (g.saved) setPast(g.profile.game.id, { saved: true });
      setMessage({ text: t('games.imported', { count: list.length }) });
    } catch {
      setMessage({ bad: true, text: t('games.badFile') });
    }
  };

  return (
    <main className="page" style={{ maxWidth: 760 }}>
      <div className="topbar">
        <h1 style={{ margin: 0 }}>{t('games.title')}</h1>
        <Link className="btn" to="/">{t('common.back')}</Link>
      </div>
      {message && <p className={message.bad ? 'error' : 'notice'} role={message.bad ? 'alert' : 'status'}>{message.text}</p>}
      <section className="panel">
        <h2>{t('games.connected')}</h2>
        <OpenList sandbox={false} />
        <p className="hint">{t('games.connectedHint', { max: MAX_OPEN })}</p>
      </section>
      <section className="panel" style={{ marginTop: '1rem' }}>
        <h2>{t('games.past')}</h2>
        {past.length ? <ul className="rows">{past.map((g) => <PastRow key={g.profile.game.id} game={g} now={now} onError={fail} />)}</ul> : <p className="hint">{t('games.pastNone')}</p>}
        <p className="hint">{t('games.pastHint')}</p>
        <div className="row-actions">
          {past.length > 0 && <button className="btn" onClick={() => void exportPast(past).then((b) => saveFile(b, 'mes-parties.maplink.json')).catch(fail)}><Icon name="download" /> {t('games.export')}</button>}
          <label className="btn">
            {t('games.import')}
            <input type="file" accept=".json,application/json" hidden onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void open(f);
            }} />
          </label>
        </div>
        <p className="hint">{t('games.exportHint')}</p>
      </section>
    </main>
  );
}
