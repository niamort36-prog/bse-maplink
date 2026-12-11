import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import type { Map as MlMap } from 'maplibre-gl';
import {
  BASEMAP_IDS,
  GAME_TRANSITIONS,
  type Game,
  type Member,
  type Polygon,
  type Rank,
  type Team,
  type Unit,
} from '@bse/shared';
import { api } from '../api/client';
import { TacticalMap } from '../map/TacticalMap';
import { InvitePanel } from '../invites/InvitePanel';
import { useAsync } from '../ui/useAsync';
import { errorMessage } from '../ui/errors';
import { ConsoleLayout } from './ConsoleLayout';
import { LiveTab } from './LiveTab';

const TABS = ['general', 'live', 'teams', 'ranks', 'units', 'invites', 'members'] as const;
type Tab = (typeof TABS)[number];

/** ISO → valeur d'un champ datetime-local (heure locale de l'appareil). */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Page de pilotage d'une partie (§3.1 à §3.6). */
export function GamePage() {
  const { gameId = '' } = useParams();
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState<Tab>('general');
  const game = useAsync(() => api<Game>(`/games/${gameId}`), [gameId]);
  const teams = useAsync(() => api<Team[]>(`/games/${gameId}/teams`), [gameId]);
  const units = useAsync(() => api<Unit[]>(`/games/${gameId}/units`), [gameId]);
  const ranks = useAsync(() => api<Rank[]>(`/games/${gameId}/ranks`), [gameId]);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err, t, i18n.language));
    }
  };

  if (game.error) return <ConsoleLayout><p className="error">{errorMessage(game.error, t, i18n.language)}</p></ConsoleLayout>;
  if (!game.data) return <ConsoleLayout><p className="dim">{t('common.loading')}</p></ConsoleLayout>;
  const g = game.data;
  const readOnly = g.status === 'archived';

  return (
    <ConsoleLayout>
      <p><Link to="/console">← {t('console.games')}</Link></p>
      <div className="topbar">
        <h1 style={{ margin: 0 }}>{g.name}</h1>
        <span className="status-pill">{t(`status.${g.status}`)}</span>
      </div>
      {readOnly && <p className="notice">{t('console.archivedNotice')}</p>}

      <div className="tabs" role="tablist">
        {TABS.map((id) => (
          <button key={id} role="tab" className="btn" aria-selected={tab === id} onClick={() => setTab(id)}>
            {t(`console.tabs.${id}`)}
          </button>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}

      {tab === 'general' && <GeneralTab game={g} readOnly={readOnly} run={run} onSaved={(next) => game.setData(next)} />}
      {tab === 'live' && <LiveTab game={g} />}
      {tab === 'teams' && <TeamsTab gameId={gameId} teams={teams.data ?? []} readOnly={readOnly} run={run} reload={teams.reload} />}
      {tab === 'ranks' && <RanksTab gameId={gameId} ranks={ranks.data ?? []} readOnly={readOnly} run={run} reload={ranks.reload} />}
      {tab === 'units' && (
        <UnitsTab gameId={gameId} teams={teams.data ?? []} units={units.data ?? []} readOnly={readOnly} run={run} reload={units.reload} />
      )}
      {tab === 'invites' && teams.data && units.data && ranks.data && (
        <InvitePanel gameId={gameId} as="orga" viewerLevel={1} teams={teams.data} units={units.data} ranks={ranks.data} readOnly={readOnly} />
      )}
      {tab === 'members' && <MembersTab gameId={gameId} teams={teams.data ?? []} ranks={ranks.data ?? []} units={units.data ?? []} />}
    </ConsoleLayout>
  );
}

type Run = (fn: () => Promise<unknown>) => Promise<void>;

function GeneralTab({ game, readOnly, run, onSaved }: { game: Game; readOnly: boolean; run: Run; onSaved: (g: Game) => void }) {
  const { t } = useTranslation();
  const [map, setMap] = useState<MlMap | null>(null);
  const [saved, setSaved] = useState(false);

  const patch = (body: Partial<Game>) =>
    run(async () => {
      onSaved(await api<Game>(`/games/${game.id}`, { method: 'PATCH', body }));
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    });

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
      retentionDays: Number(f.get('retentionDays')),
      aggregationZoom: Number(f.get('aggregationZoom')),
      // Une ligne = un message rapide (§4.8).
      quickMessages: String(f.get('quickMessages'))
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 12),
    });
  };

  /** Emprise = rectangle de la vue courante (§3.1). Le dessin libre viendra avec les outils de zone. */
  const useView = () => {
    if (!map) return;
    const b = map.getBounds();
    const [w, s, e, n] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    const bounds: Polygon = { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] };
    void patch({ bounds });
  };

  return (
    <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))' }}>
      <form className="panel" onSubmit={save}>
        <fieldset disabled={readOnly} style={{ border: 'none', padding: 0, margin: 0 }}>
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
              <label htmlFor="g-tz">{t('console.timezone')}</label>
              <input id="g-tz" name="timezone" defaultValue={game.timezone} />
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
              <label htmlFor="g-ret">{t('console.retention')}</label>
              <input id="g-ret" name="retentionDays" type="number" min={1} max={3650} defaultValue={game.retentionDays} />
            </div>
            <div className="field">
              <label htmlFor="g-agg">{t('live.aggregationZoom')}</label>
              <input id="g-agg" name="aggregationZoom" type="number" min={10} max={20} step={0.5} defaultValue={game.aggregationZoom} />
              <span className="hint">{t('live.aggregationZoomHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="g-quick">{t('chat.quickMessages')}</label>
              <textarea id="g-quick" name="quickMessages" rows={6} defaultValue={game.quickMessages.join('\n')} />
              <span className="hint">{t('chat.quickMessagesHint')}</span>
            </div>
          </div>
          <button className="btn btn-primary" type="submit">{t('common.save')}</button>{' '}
          {saved && <span className="dim">{t('console.saved')}</span>}
        </fieldset>

        <h2 style={{ marginTop: '1.5rem' }}>{t('console.status')}</h2>
        <div className="row-actions">
          {GAME_TRANSITIONS[game.status].map((to) => (
            <button
              key={to}
              type="button"
              className="btn"
              onClick={() => void run(async () => onSaved(await api<Game>(`/games/${game.id}/status`, { method: 'POST', body: { status: to } })))}
            >
              {t('console.goTo', { status: t(`status.${to}`) })}
            </button>
          ))}
        </div>
      </form>

      <section className="panel">
        <h2>{t('console.bounds')}</h2>
        <p className="hint">{t('console.boundsHint')}</p>
        <div style={{ position: 'relative', height: 380, marginBottom: '1rem' }}>
          <TacticalMap basemap={game.defaultBasemap} bounds={game.bounds} fitToBounds onReady={setMap} />
        </div>
        {!game.bounds && <p className="dim">{t('console.noBounds')}</p>}
        <div className="row-actions">
          <button className="btn btn-primary" onClick={useView} disabled={readOnly || !map}>{t('console.useView')}</button>
          {game.bounds && <button className="btn" disabled={readOnly} onClick={() => void patch({ bounds: null })}>{t('console.clearBounds')}</button>}
        </div>
      </section>
    </div>
  );
}

function TeamsTab({ gameId, teams, readOnly, run, reload }: { gameId: string; teams: Team[]; readOnly: boolean; run: Run; reload: () => void }) {
  const { t } = useTranslation();
  const add = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    void run(async () => {
      await api(`/games/${gameId}/teams`, { method: 'POST', body: { name: f.get('name'), color: f.get('color') } });
      form.reset();
      reload();
    });
  };
  const remove = (team: Team) => {
    if (!confirm(t('console.confirmDelete', { name: team.name }))) return;
    void run(async () => {
      await api(`/games/${gameId}/teams/${team.id}`, { method: 'DELETE' });
      reload();
    });
  };
  return (
    <div className="stack">
      <section className="panel">
        {teams.length === 0 && <p className="dim">{t('console.noTeams')}</p>}
        <ul className="rows">
          {teams.map((team) => (
            <li key={team.id} className="row">
              <span><span className="swatch" style={{ background: team.color }} />{team.name}</span>
              {!readOnly && <button className="btn" onClick={() => remove(team)}>{t('console.delete')}</button>}
            </li>
          ))}
        </ul>
      </section>
      {!readOnly && (
        <form className="panel grid-form" onSubmit={add}>
          <div className="field">
            <label htmlFor="t-name">{t('console.teamName')}</label>
            <input id="t-name" name="name" required maxLength={60} />
          </div>
          <div className="field">
            <label htmlFor="t-color">{t('console.teamColor')}</label>
            <input id="t-color" name="color" type="color" defaultValue="#A48323" />
          </div>
          <div className="field" style={{ justifyContent: 'flex-end' }}>
            <button className="btn btn-primary" type="submit">{t('console.addTeam')}</button>
          </div>
        </form>
      )}
    </div>
  );
}

function RanksTab({ gameId, ranks, readOnly, run, reload }: { gameId: string; ranks: Rank[]; readOnly: boolean; run: Run; reload: () => void }) {
  const { t } = useTranslation();
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = ranks.map((r) => ({ level: r.level, label: String(f.get(`rank-${r.level}`)) }));
    void run(async () => {
      await api(`/games/${gameId}/ranks`, { method: 'PUT', body });
      reload();
    });
  };
  return (
    <form className="panel" onSubmit={save}>
      <fieldset disabled={readOnly} style={{ border: 'none', padding: 0, margin: 0 }}>
        {ranks.map((r) => (
          <div key={r.level} className="field">
            <label htmlFor={`rank-${r.level}`}>{t('console.rankLevel', { level: r.level })}</label>
            <input id={`rank-${r.level}`} name={`rank-${r.level}`} defaultValue={r.label} required maxLength={40} />
          </div>
        ))}
        <button className="btn btn-primary" type="submit">{t('common.save')}</button>
      </fieldset>
    </form>
  );
}

function UnitsTab(props: { gameId: string; teams: Team[]; units: Unit[]; readOnly: boolean; run: Run; reload: () => void }) {
  const { gameId, teams, units, readOnly, run, reload } = props;
  const { t } = useTranslation();
  const [picked, setTeamId] = useState('');
  // Les équipes peuvent arriver après l'ouverture de l'onglet : on retombe sur la première.
  const teamId = picked || teams[0]?.id || '';
  const add = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    void run(async () => {
      await api(`/games/${gameId}/units`, {
        method: 'POST',
        body: {
          teamId,
          name: f.get('name'),
          kind: f.get('kind'),
          parentId: f.get('parentId') || null,
          radioFrequency: f.get('radioFrequency') || null,
        },
      });
      form.reset();
      reload();
    });
  };
  const remove = (u: Unit) => {
    if (!confirm(t('console.confirmDelete', { name: u.name }))) return;
    void run(async () => {
      await api(`/games/${gameId}/units/${u.id}`, { method: 'DELETE' });
      reload();
    });
  };
  const nameOf = (id: string | null) => units.find((u) => u.id === id)?.name;
  return (
    <div className="stack">
      {teams.map((team) => (
        <section key={team.id} className="panel">
          <h2><span className="swatch" style={{ background: team.color }} />{team.name}</h2>
          {units.filter((u) => u.teamId === team.id).length === 0 && <p className="dim">{t('console.noUnits')}</p>}
          <ul className="rows">
            {units
              .filter((u) => u.teamId === team.id)
              .map((u) => (
                <li key={u.id} className="row">
                  <span>
                    <strong>{u.name}</strong> <span className="dim">{t(`console.kinds.${u.kind}`)}</span>
                    {u.parentId && <span className="dim"> · {nameOf(u.parentId)}</span>}
                    {u.radioFrequency && <span className="data dim"> · {u.radioFrequency}</span>}
                  </span>
                  {!readOnly && <button className="btn" onClick={() => remove(u)}>{t('console.delete')}</button>}
                </li>
              ))}
          </ul>
        </section>
      ))}
      {!readOnly && teams.length > 0 && (
        <form className="panel grid-form" onSubmit={add}>
          <div className="field">
            <label htmlFor="u-team">{t('invite.team')}</label>
            <select id="u-team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="u-name">{t('console.unitName')}</label>
            <input id="u-name" name="name" required maxLength={60} />
          </div>
          <div className="field">
            <label htmlFor="u-kind">{t('console.unitKind')}</label>
            <select id="u-kind" name="kind" defaultValue="squad">
              {(['section', 'squad', 'team'] as const).map((k) => <option key={k} value={k}>{t(`console.kinds.${k}`)}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="u-parent">{t('console.unitParent')}</label>
            <select id="u-parent" name="parentId" defaultValue="">
              <option value="">{t('console.noParent')}</option>
              {units.filter((u) => u.teamId === teamId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="u-radio">{t('console.radio')}</label>
            <input id="u-radio" name="radioFrequency" className="data" maxLength={20} placeholder="146.500" />
          </div>
          <div className="field" style={{ justifyContent: 'flex-end' }}>
            <button className="btn btn-primary" type="submit">{t('console.addUnit')}</button>
          </div>
        </form>
      )}
    </div>
  );
}

function MembersTab({ gameId, teams, ranks, units }: { gameId: string; teams: Team[]; ranks: Rank[]; units: Unit[] }) {
  const { t, i18n } = useTranslation();
  const members = useAsync(() => api<Member[]>(`/games/${gameId}/members`), [gameId]);
  return (
    <section className="panel">
      <div className="topbar" style={{ marginBottom: 0 }}>
        <h2 style={{ margin: 0 }}>{t('console.tabs.members')} ({members.data?.length ?? 0})</h2>
        <button className="btn" onClick={members.reload}>↻</button>
      </div>
      {members.data?.length === 0 && <p className="dim">{t('console.noMembers')}</p>}
      <ul className="rows">
        {members.data?.map((m) => {
          const team = teams.find((x) => x.id === m.teamId);
          return (
            <li key={m.membershipId} className="row">
              <span>
                {team && <span className="swatch" style={{ background: team.color }} />}
                <strong>{m.nickname}</strong>
                {m.callsign && <span className="data dim"> [{m.callsign}]</span>}
                <span className="dim"> · {ranks.find((r) => r.level === m.level)?.label} · {t(`roles.${m.individualRole}`)}</span>
                {m.unitId && <span className="dim"> · {units.find((u) => u.id === m.unitId)?.name}</span>}
              </span>
              <span className="dim data">{new Date(m.joinedAt).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
