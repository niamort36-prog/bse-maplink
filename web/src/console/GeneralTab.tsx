import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import type { Map as MlMap } from 'maplibre-gl';
import { BASEMAP_IDS, DELETABLE_STATUSES, type Game, type Polygon } from '@bse/shared';
import { api } from '../api/client';
import { TacticalMap } from '../map/TacticalMap';
import { useAsync } from '../ui/useAsync';
import { Icon } from '../ui/Icon';
import { FeaturesSection } from './FeaturesSection';
import { TerrainsSection } from './TerrainsSection';
import type { GameTab } from './GameNav';
import type { Run } from './GamePage';

/** ISO → valeur d'un champ datetime-local (heure locale de l'appareil). */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Tableau de bord d'une partie (D118) : ce qui reste à préparer, le terrain, les réglages, les outils des joueurs. */
export function GeneralTab({ game, teams, units, readOnly, run, onSaved, onReload }: { game: Game; teams: number; units: number; readOnly: boolean; run: Run; onSaved: (g: Game) => void; onReload: () => void }) {
  const { t } = useTranslation();
  const [map, setMap] = useState<MlMap | null>(null);
  const patch = (body: Partial<Game>) => run(async () => onSaved(await api<Game>(`/games/${game.id}`, { method: 'PATCH', body })));

  /** Emprise = rectangle de la vue courante (§3.1). */
  const useView = () => {
    if (!map) return;
    const b = map.getBounds();
    const [w, s, e, n] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    const bounds: Polygon = { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] };
    void patch({ bounds });
  };

  return (
    <div className="general-grid">
      <div className="stack">
        <PrepList game={game} teams={teams} units={units} />
        <TerrainsSection game={game} readOnly={readOnly} run={run} onApplied={onReload} />
      </div>
      <div className="stack">
        <section className="panel">
          <h2><Icon name="pin" /> {t('console.bounds')}</h2>
          <p className="hint">{t('console.boundsHint')}</p>
          <div className="bounds-map">
            <TacticalMap basemap={game.defaultBasemap} bounds={game.bounds} fitToBounds onReady={setMap} />
          </div>
          {!game.bounds && <p className="dim">{t('console.noBounds')}</p>}
          <div className="row-actions">
            <button className="btn btn-primary" onClick={useView} disabled={readOnly || !map}>{t('console.useView')}</button>
            {game.bounds && <button className="btn" disabled={readOnly} onClick={() => void patch({ bounds: null })}>{t('console.clearBounds')}</button>}
          </div>
        </section>
        <DetailsSection game={game} readOnly={readOnly} patch={patch} />
      </div>
      <div className="stack">
        <FeaturesSection game={game} readOnly={readOnly} patch={patch} />
        <QuickMessages list={game.quickMessages} readOnly={readOnly} onChange={(quickMessages) => void patch({ quickMessages })} />
        <RetentionSection game={game} run={run} onSaved={onSaved} />
      </div>
    </div>
  );
}

/** Ce qui est prêt et ce qui manque ; chaque ligne ouvre sa fenêtre. Les lignes facultatives ne comptent pas. */
function PrepList({ game, teams, units }: { game: Game; teams: number; units: number }) {
  const { t } = useTranslation();
  const useCount = (path: string, count: (r: unknown) => number) => useAsync(() => api<unknown>(`/games/${game.id}/${path}`).then(count), [game.id]).data;
  const size = (r: unknown) => (Array.isArray(r) ? r.length : 0);
  const invites = useCount('invites', size);
  const missions = useCount('missions', size);
  const perks = useCount('perks', (r) => size((r as { grants?: unknown }).grants));
  const items: Array<[key: string, done: boolean, tab: GameTab | null, optional?: boolean]> = [
    ['dates', !!game.startsAt, null],
    ['bounds', !!game.bounds, null],
    ['teams', teams >= 2, 'teams'],
    ['units', units > 0, 'units'],
    ['invites', !!invites, 'invites'],
    ['modes', game.modes.length > 0, 'modes', true],
    ['perks', !!perks, 'perks', true],
    ['missions', !!missions, 'missions', true],
  ];
  const needed = items.filter(([, , , optional]) => !optional);
  const done = needed.filter(([, ok]) => ok).length;
  return (
    <section className="panel prep">
      <h2><Icon name="check" /> {t('console.prep.title')} <span className="status-pill">{done} / {needed.length}</span></h2>
      <progress value={done} max={needed.length} aria-label={t('console.prep.title')} />
      <ul>
        {items.map(([key, ok, tab, optional]) => {
          const body = (
            <>
              <span className="tick" data-on={ok || undefined}>{ok && <Icon name="check" size={14} />}</span>
              <span className={ok ? 'dim' : 'todo'}>{t(`console.prep.${key}`)}</span>
              {optional && <span className="hint">{t('console.prep.optional')}</span>}
              {tab && <span className="dim go" aria-hidden>›</span>}
            </>
          );
          return <li key={key}>{tab ? <Link to={`#${tab}`}>{body}</Link> : <div>{body}</div>}</li>;
        })}
      </ul>
    </section>
  );
}

/** Nom, dates et carte : un résumé, et le formulaire à la demande (ouvert d'emblée sur une partie neuve). */
function DetailsSection({ game, readOnly, patch }: { game: Game; readOnly: boolean; patch: (body: Partial<Game>) => Promise<void> }) {
  const { t, i18n } = useTranslation();
  const [editing, setEditing] = useState(game.status === 'draft' && !game.startsAt);
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const date = (k: string) => (f.get(k) ? new Date(String(f.get(k))).toISOString() : null);
    void patch({
      name: String(f.get('name')),
      description: String(f.get('description')),
      timezone: String(f.get('timezone')),
      startsAt: date('startsAt'),
      endsAt: date('endsAt'),
      defaultBasemap: String(f.get('defaultBasemap')) as Game['defaultBasemap'],
      aggregationZoom: Number(f.get('aggregationZoom')),
    }).then(() => setEditing(false));
  };
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }) : '—');

  if (!editing || readOnly)
    return (
      <section className="panel">
        <h2>
          <Icon name="gear" /> {t('console.details')}
          {!readOnly && <button className="btn" onClick={() => setEditing(true)}><Icon name="pencil" /> {t('console.edit')}</button>}
        </h2>
        {game.description && <p>{game.description}</p>}
        <dl className="facts">
          {[
            [t('console.startsAt'), when(game.startsAt)],
            [t('console.endsAt'), when(game.endsAt)],
            [t('console.defaultBasemap'), t(`basemap.${game.defaultBasemap}`)],
            [t('console.timezone'), game.timezone],
            [t('live.aggregationZoom'), game.aggregationZoom],
          ].map(([label, value]) => (
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
          ))}
        </dl>
      </section>
    );
  return (
    <form className="panel" onSubmit={save}>
      <h2><Icon name="gear" /> {t('console.details')}</h2>
      <div className="field">
        <label htmlFor="g-name">{t('console.gameName')}</label>
        <input id="g-name" name="name" defaultValue={game.name} required minLength={2} />
      </div>
      <div className="field">
        <label htmlFor="g-desc">{t('console.description')}</label>
        <input id="g-desc" name="description" defaultValue={game.description} />
      </div>
      <div className="grid-form">
        <div className="field">
          <label htmlFor="g-start">{t('console.startsAt')}</label>
          <input id="g-start" name="startsAt" type="datetime-local" defaultValue={toLocalInput(game.startsAt)} />
        </div>
        <div className="field">
          <label htmlFor="g-end">{t('console.endsAt')}</label>
          <input id="g-end" name="endsAt" type="datetime-local" defaultValue={toLocalInput(game.endsAt)} />
        </div>
        <div className="field">
          <label htmlFor="g-bm">{t('console.defaultBasemap')}</label>
          <select id="g-bm" name="defaultBasemap" defaultValue={game.defaultBasemap}>
            {BASEMAP_IDS.map((id) => (
              <option key={id} value={id}>{t(`basemap.${id}`)}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="g-tz">{t('console.timezone')}</label>
          <input id="g-tz" name="timezone" defaultValue={game.timezone} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="g-agg">{t('live.aggregationZoom')}</label>
        <input id="g-agg" name="aggregationZoom" type="number" min={10} max={20} step={0.5} defaultValue={game.aggregationZoom} />
        <span className="hint">{t('live.aggregationZoomHint')}</span>
      </div>
      <div className="row-actions">
        <button className="btn btn-primary" type="submit">{t('common.save')}</button>
        <button className="btn" type="button" onClick={() => setEditing(false)}>{t('common.cancel')}</button>
      </div>
    </form>
  );
}

/** Messages rapides (§4.8) : une étiquette par message, retirée d'un toucher. */
function QuickMessages({ list, readOnly, onChange }: { list: string[]; readOnly: boolean; onChange: (list: string[]) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  return (
    <section className="panel">
      <h2><Icon name="mail" /> {t('chat.quickMessages')}</h2>
      <p className="hint">{t('chat.quickMessagesHint')}</p>
      <ul className="tokens">
        {list.map((m, i) => (
          <li key={`${i}-${m}`} className="token">
            {m}
            {!readOnly && <button type="button" aria-label={`${t('console.delete')} : ${m}`} onClick={() => onChange(list.filter((_, k) => k !== i))}>✕</button>}
          </li>
        ))}
      </ul>
      {!readOnly && list.length < 12 && (
        <form
          className="token-add"
          onSubmit={(e) => {
            e.preventDefault();
            const m = text.trim();
            if (!m) return;
            onChange([...list, m]);
            setText('');
          }}
        >
          <input value={text} maxLength={60} placeholder={t('console.quickAdd')} aria-label={t('console.quickAdd')} onChange={(e) => setText(e.target.value)} />
          <button className="btn btn-icon" type="submit" disabled={!text.trim()} aria-label={t('console.quickAdd')}><Icon name="plus" /></button>
        </form>
      )}
    </section>
  );
}

/**
 * Conservation et suppression (§9, D68) : réglable même partie archivée. La
 * partie est effacée d'elle-même à la date affichée ; l'orga peut aussi la
 * supprimer tout de suite, sauf en plein jeu.
 */
function RetentionSection({ game, run, onSaved }: { game: Game; run: Run; onSaved: (g: Game) => void }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [days, setDays] = useState(game.retentionDays);
  useEffect(() => setDays(game.retentionDays), [game.retentionDays]);
  const fmt = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: 'numeric', month: 'long', year: 'numeric' });
  const deletable = DELETABLE_STATUSES.includes(game.status);
  const valid = Number.isInteger(days) && days >= 1 && days <= 3650;

  const remove = () => {
    if (!confirm(t('console.deleteGameConfirm', { name: game.name }))) return;
    void run(async () => {
      await api(`/games/${game.id}`, { method: 'DELETE' });
      void navigate('/console');
    });
  };

  return (
    <section className="panel">
      <h2><Icon name="trash" /> {t('console.retentionTitle')}</h2>
      <div className="field">
        <label htmlFor="g-ret">{t('console.retention')}</label>
        <div className="row-actions">
          <input id="g-ret" type="number" min={1} max={3650} value={Number.isNaN(days) ? '' : days} onChange={(e) => setDays(e.target.valueAsNumber)} style={{ maxWidth: '8rem' }} />
          <button
            type="button"
            className="btn"
            disabled={!valid || days === game.retentionDays}
            onClick={() => void run(async () => onSaved(await api<Game>(`/games/${game.id}`, { method: 'PATCH', body: { retentionDays: days } })))}
          >
            {t('common.save')}
          </button>
        </div>
        <span className="hint">
          {game.purgeAt ? t('console.purgeAt', { date: fmt(game.purgeAt) }) : t('console.purgeAfterEnd', { count: game.retentionDays })}
        </span>
      </div>
      <button type="button" className="btn btn-danger" disabled={!deletable} onClick={remove}>
        {t('console.deleteGame')}
      </button>
      {!deletable && <p className="hint">{t('console.deleteGameRunning')}</p>}
    </section>
  );
}

