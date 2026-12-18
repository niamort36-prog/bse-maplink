import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import type { Map as MlMap } from 'maplibre-gl';
import {
  BASEMAP_IDS,
  DELETABLE_STATUSES,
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
import { PerksTab } from '../perks/PerksTab';
import { IntegrationsTab } from './IntegrationsTab';
import { FlagsTab } from '../flags/FlagsTab';
import { MissionsTab } from '../missions/MissionsTab';
import { OrbatEditor, type OrbatActions } from '../orbat/OrbatEditor';
import { FeaturesSection } from './FeaturesSection';
import { TerrainsSection } from './TerrainsSection';

const ORGA_ACTOR = { kind: 'orga' as const };

const TABS = ['general', 'live', 'teams', 'ranks', 'units', 'perks', 'modes', 'missions', 'invites', 'members', 'integrations'] as const;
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
  // L'onglet ouvert est gardé dans l'adresse (#live…) : un rechargement y revient.
  const [tab, setTabState] = useState<Tab>(() => {
    const h = window.location.hash.slice(1);
    return (TABS as readonly string[]).includes(h) ? (h as Tab) : 'general';
  });
  const setTab = (id: Tab) => {
    setTabState(id);
    window.history.replaceState(null, '', `#${id}`);
  };
  // Sur téléphone les onglets défilent sur une ligne : l'onglet ouvert reste visible.
  useEffect(() => {
    document.querySelector('.tabs [aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab]);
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
      <div className="game-head">
        <Link to="/console" className="back-link">← {t('console.games')}</Link>
        <h1>{g.name}</h1>
        <span className="status-pill">{t(`status.${g.status}`)}</span>
        {g.status !== 'draft' && g.status !== 'open' && <Link className="btn" to={`/console/games/${g.id}/replay`}>{t('replay.open')}</Link>}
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

      {tab === 'general' && (
        <GeneralTab
          game={g}
          readOnly={readOnly}
          run={run}
          onSaved={(next) => game.setData(next)}
          onReload={() => {
            game.reload();
            teams.reload();
            units.reload();
            ranks.reload();
          }}
        />
      )}
      {tab === 'live' && <LiveTab game={g} />}
      {tab === 'teams' && <TeamsTab gameId={gameId} teams={teams.data ?? []} readOnly={readOnly} run={run} reload={teams.reload} />}
      {tab === 'ranks' && <RanksTab gameId={gameId} ranks={ranks.data ?? []} readOnly={readOnly} run={run} reload={ranks.reload} />}
      {tab === 'units' && (
        <UnitsTab gameId={gameId} teams={teams.data ?? []} units={units.data ?? []} ranks={ranks.data ?? []} readOnly={readOnly} run={run} reload={units.reload} />
      )}
      {tab === 'perks' && <PerksTab game={g} teams={teams.data ?? []} readOnly={readOnly || g.status === 'ended'} run={run} onSaved={(next) => game.setData(next)} />}
      {tab === 'modes' && <FlagsTab game={g} teams={teams.data ?? []} readOnly={readOnly} run={run} onSaved={(next) => game.setData(next)} />}
      {tab === 'missions' && <MissionsTab game={g} teams={teams.data ?? []} units={units.data ?? []} readOnly={readOnly || g.status === 'archived'} run={run} />}
      {tab === 'invites' && teams.data && units.data && ranks.data && (
        <InvitePanel gameId={gameId} as="orga" viewerLevel={1} teams={teams.data} units={units.data} ranks={ranks.data} readOnly={readOnly} />
      )}
      {tab === 'integrations' && <IntegrationsTab game={g} teams={teams.data ?? []} readOnly={readOnly} run={run} onSaved={(next) => game.setData(next)} />}
      {tab === 'members' && <MembersTab gameId={gameId} teams={teams.data ?? []} ranks={ranks.data ?? []} units={units.data ?? []} />}
    </ConsoleLayout>
  );
}

type Run = (fn: () => Promise<unknown>) => Promise<void>;

function GeneralTab({ game, readOnly, run, onSaved, onReload }: { game: Game; readOnly: boolean; run: Run; onSaved: (g: Game) => void; onReload: () => void }) {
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

        <RetentionSection game={game} run={run} onSaved={onSaved} />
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
      <FeaturesSection game={game} readOnly={readOnly} patch={patch} />
      <TerrainsSection game={game} readOnly={readOnly} run={run} onApplied={onReload} />
    </div>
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
    <>
      <h2 style={{ marginTop: '1.5rem' }}>{t('console.retentionTitle')}</h2>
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
    </>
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

function UnitsTab(props: { gameId: string; teams: Team[]; units: Unit[]; ranks: Rank[]; readOnly: boolean; run: Run; reload: () => void }) {
  const { gameId, teams, units, ranks, readOnly, run, reload } = props;
  const members = useAsync(() => api<Member[]>(`/games/${gameId}/members`), [gameId]);
  const refresh = () => {
    reload();
    members.reload();
  };
  const actions: OrbatActions = {
    createUnit: async (body) => {
      await api(`/games/${gameId}/units`, { method: 'POST', body });
      refresh();
    },
    patchUnit: async (unitId, patch) => {
      await api(`/games/${gameId}/units/${unitId}`, { method: 'PATCH', body: patch });
      refresh();
    },
    deleteUnit: async (unitId) => {
      await api(`/games/${gameId}/units/${unitId}`, { method: 'DELETE' });
      refresh();
    },
    placeMember: async (membershipId, unitId) => {
      await api(`/games/${gameId}/members/${membershipId}/unit`, { method: 'PUT', body: { unitId } });
      refresh();
    },
  };
  return (
    <section className="panel">
      <OrbatEditor
        teams={teams}
        units={units}
        members={(members.data ?? []).map((m) => ({ ...m, name: m.callsign || m.nickname }))}
        actor={ORGA_ACTOR}
        rankLabel={(level) => ranks.find((r) => r.level === level)?.label ?? String(level)}
        actions={actions}
        readOnly={readOnly}
        run={run}
      />
    </section>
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
