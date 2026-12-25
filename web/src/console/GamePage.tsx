import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useParams } from 'react-router';
import type { Game, GameStatus, Member, Rank, Team, Unit } from '@bse/shared';
import { api } from '../api/client';
import { InvitePanel } from '../invites/InvitePanel';
import { useAsync } from '../ui/useAsync';
import { Icon } from '../ui/Icon';
import { errorMessage } from '../ui/errors';
import { ConsoleLayout } from './ConsoleLayout';
import { LiveTab } from './LiveTab';
import { PerksTab } from '../perks/PerksTab';
import { IntegrationsTab } from './IntegrationsTab';
import { FlagsTab } from '../flags/FlagsTab';
import { MissionsTab } from '../missions/MissionsTab';
import { OrbatEditor, type OrbatActions } from '../orbat/OrbatEditor';
import { GeneralTab } from './GeneralTab';
import { GameHead } from './GameHead';
import { GameNav, GAME_TABS, type GameTab } from './GameNav';

const ORGA_ACTOR = { kind: 'orga' as const };

/** Page de pilotage d'une partie (§3.1 à §3.6). */
export function GamePage() {
  const { gameId = '' } = useParams();
  const { t, i18n } = useTranslation();
  // La fenêtre ouverte est dans l'adresse (#live…) : un rechargement y revient.
  const hash = useLocation().hash.slice(1);
  const tab: GameTab = hash === 'ranks' ? 'teams' : (GAME_TABS as string[]).includes(hash) ? (hash as GameTab) : 'general';
  useEffect(() => void window.scrollTo(0, 0), [tab]);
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

  const setStatus = (status: GameStatus) => void run(async () => game.setData(await api<Game>(`/games/${gameId}/status`, { method: 'POST', body: { status } })));

  return (
    <ConsoleLayout nav={<GameNav gameId={gameId} current={tab} />} head={<GameHead game={g} onStatus={setStatus} />}>
      {readOnly && <p className="notice">{t('console.archivedNotice')}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      {tab === 'general' && (
        <GeneralTab
          game={g}
          teams={teams.data?.length ?? 0}
          units={units.data?.length ?? 0}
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
      {tab === 'live' && <LiveTab game={g} onChanged={game.reload} />}
      {tab === 'teams' && (
        <div className="cards-2">
          <TeamsTab gameId={gameId} teams={teams.data ?? []} readOnly={readOnly} run={run} reload={teams.reload} />
          <RanksTab key={(ranks.data ?? []).map((r) => r.label).join('|')} gameId={gameId} ranks={ranks.data ?? []} readOnly={readOnly} run={run} reload={ranks.reload} />
        </div>
      )}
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

export type Run = (fn: () => Promise<unknown>) => Promise<void>;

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
  const patch = (team: Team, body: Partial<Team>) =>
    void run(async () => {
      await api(`/games/${gameId}/teams/${team.id}`, { method: 'PATCH', body: { name: team.name, color: team.color, ...body } });
      reload();
    });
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
        <h2><Icon name="group" /> {t('console.teamsTitle')}</h2>
        {teams.length === 0 && <p className="dim">{t('console.noTeams')}</p>}
        <ul className="rows">
          {teams.map((team) => (
            <li key={`${team.id}-${team.name}-${team.color}`} className="row team-row">
              {/* Enregistré en quittant le champ : le sélecteur de couleur change à chaque mouvement. */}
              <input type="color" defaultValue={team.color} disabled={readOnly} aria-label={`${t('console.teamColor')} : ${team.name}`} onBlur={(e) => e.target.value.toLowerCase() !== team.color.toLowerCase() && patch(team, { color: e.target.value })} />
              <input
                defaultValue={team.name}
                maxLength={60}
                disabled={readOnly}
                aria-label={t('console.teamName')}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                onBlur={(e) => {
                  const name = e.target.value.trim();
                  if (!name) e.target.value = team.name;
                  else if (name !== team.name) patch(team, { name });
                }}
              />
              {!readOnly && <button className="btn btn-icon btn-danger" onClick={() => remove(team)} title={t('console.delete')} aria-label={`${t('console.delete')} : ${team.name}`}><Icon name="trash" /></button>}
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
      <h2><Icon name="ranks" /> {t('console.ranksTitle')}</h2>
      <fieldset disabled={readOnly} style={{ border: 'none', padding: 0, margin: 0 }}>
        {ranks.map((r) => (
          <div key={r.level} className="field rank-row">
            <label htmlFor={`rank-${r.level}`} title={t('console.rankLevel', { level: r.level })}>{r.level}</label>
            <input id={`rank-${r.level}`} name={`rank-${r.level}`} defaultValue={r.label} required maxLength={40} />
          </div>
        ))}
        <p className="hint">{t('console.ranksHint')}</p>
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
        <h2 style={{ margin: 0 }}><Icon name="list" /> {t('console.tabs.members')} ({members.data?.length ?? 0})</h2>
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
