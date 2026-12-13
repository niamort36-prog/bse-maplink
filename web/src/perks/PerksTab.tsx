import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_PERK_LEVELS, DRONE_ICON_VISIBILITY, LEVEL, PERK_IDS, perkParams, type CommandRules, type Game, type PerkGrant, type PerkId, type Team } from '@bse/shared';
import { api } from '../api/client';
import { useCommand } from '../command/useCommand';
import { CommandPanel } from '../command/CommandPanel';

const LEVELS = [LEVEL.commander, LEVEL.captain, LEVEL.squadLeader, LEVEL.player];
type Run = (fn: () => Promise<unknown>) => Promise<void>;

interface Draft {
  enabled: boolean;
  uses: string;
  allowedLevels: number[];
  cooldownSec: number;
  params: Record<string, unknown>;
}

const draftOf = (perkId: PerkId, g: PerkGrant | undefined): Draft => ({
  enabled: !!g,
  uses: g ? (g.uses === null ? '' : String(g.uses)) : '1',
  allowedLevels: g?.allowedLevels ?? [...DEFAULT_PERK_LEVELS],
  cooldownSec: g?.cooldownSec ?? 300,
  params: (g?.params ?? perkParams(perkId, {})) as Record<string, unknown>,
});

/** Dotations de perks par équipe (§3.5) : quels perks, combien, pour quels grades, cooldown et réglages (§5). */
export function PerksTab({ game, teams, readOnly, run, onSaved }: { game: Game; teams: Team[]; readOnly: boolean; run: Run; onSaved: (g: Game) => void }) {
  const { t } = useTranslation();
  const gameId = game.id;
  // Économie de perks (D88) : soldes relus toutes les 5 s pendant la partie (pas de temps réel dans cet onglet).
  const command = useCommand({ socket: null, gameId, as: 'orga' });
  useEffect(() => {
    if (game.status !== 'running' || !game.commandRules.enabled) return;
    const id = window.setInterval(() => void command.refresh(), 5_000);
    return () => window.clearInterval(id);
  }, [game.status, game.commandRules.enabled, command.refresh]);
  const saveCommand = (commandRules: CommandRules) =>
    run(async () => {
      onSaved(await api<Game>(`/games/${gameId}`, { method: 'PATCH', body: { commandRules } }));
      await command.refresh();
    });
  const [grants, setGrants] = useState<PerkGrant[] | null>(null);
  const reload = () => void api<{ grants: PerkGrant[] }>(`/games/${gameId}/perks`).then((r) => setGrants(r.grants), () => setGrants([]));
  useEffect(reload, [gameId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!grants) return <p className="dim">{t('common.loading')}</p>;
  if (teams.length === 0) return <p className="dim">{t('console.noTeams')}</p>;
  return (
    <div className="stack team-columns">
      <p className="hint">{t('perks.tabHint')}</p>
      <CommandPanel
        rules={game.commandRules}
        state={command.state}
        teams={teams}
        readOnly={readOnly}
        onRules={(r) => void saveCommand(r)}
        onAdjust={(teamId, delta, note) => void run(() => command.adjust(teamId, delta, note))}
      />
      {teams.map((team) => (
        <section key={team.id} className="panel">
          <h3 style={{ marginTop: 0 }}>
            <span className="swatch" style={{ background: team.color }} /> {team.name}
          </h3>
          {PERK_IDS.map((perkId) => (
            <GrantRow
              key={`${perkId}-${grants.find((g) => g.teamId === team.id && g.perkId === perkId)?.cooldownSec ?? 'x'}`}
              perkId={perkId}
              grant={grants.find((g) => g.teamId === team.id && g.perkId === perkId)}
              teams={teams}
              readOnly={readOnly}
              onSave={(d) =>
                run(async () => {
                  const url = `/games/${gameId}/teams/${team.id}/perks/${perkId}`;
                  if (!d.enabled) await api(url, { method: 'DELETE' });
                  else await api(url, { method: 'PUT', body: { uses: d.uses === '' ? null : Number(d.uses), allowedLevels: d.allowedLevels, cooldownSec: d.cooldownSec, params: d.params } });
                  reload();
                })
              }
            />
          ))}
        </section>
      ))}
    </div>
  );
}

function GrantRow({ perkId, grant, teams, readOnly, onSave }: { perkId: PerkId; grant: PerkGrant | undefined; teams: Team[]; readOnly: boolean; onSave: (d: Draft) => Promise<void> }) {
  const { t } = useTranslation();
  const [d, setD] = useState(() => draftOf(perkId, grant));
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const setParam = (key: string, value: unknown) => setD((x) => ({ ...x, params: { ...x.params, [key]: value } }));
  const num = (key: string, label: string, min: number, max: number, unit: string) => (
    <label>
      {label} <input type="number" min={min} max={max} value={Number(d.params[key])} onChange={(e) => setParam(key, Number(e.target.value) || min)} style={{ width: 80 }} /> {unit}
    </label>
  );
  const vis = (d.params.iconVisibility ?? { mode: 'own', teamIds: [] }) as { mode: string; teamIds: string[] };

  return (
    <form
      className="trigger-box"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(d);
      }}
    >
      <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="field-row">
          <label>
            <input type="checkbox" checked={d.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> <strong>{t(`perks.ids.${perkId}`)}</strong>
          </label>
          {grant && <span className="dim">{t('perks.usedCount', { count: grant.used })}</span>}
        </div>
        {d.enabled && (
          <>
            <div className="field-row">
              <label>
                {t('perks.uses')} <input type="number" min={0} max={999} placeholder="∞" value={d.uses} onChange={(e) => set({ uses: e.target.value })} style={{ width: 70 }} />
              </label>
              <label>
                {t('perks.cooldown')} <input type="number" min={0} max={7200} value={d.cooldownSec} onChange={(e) => set({ cooldownSec: Math.max(0, Number(e.target.value) || 0) })} style={{ width: 80 }} /> s
              </label>
            </div>
            <div className="field-row">
              <span className="dim">{t('perks.allowed')} :</span>
              {LEVELS.map((l) => (
                <label key={l}>
                  <input
                    type="checkbox"
                    checked={d.allowedLevels.includes(l)}
                    onChange={() => set({ allowedLevels: d.allowedLevels.includes(l) ? d.allowedLevels.filter((x) => x !== l) : [...d.allowedLevels, l] })}
                  />{' '}
                  {t(`zones.level.${l}`)}
                </label>
              ))}
            </div>
            {perkId === 'drone' ? (
              <>
                <div className="field-row">
                  {num('diameter', t('perks.p.diameter'), 20, 4000, 'm')}
                  {num('durationSec', t('perks.p.duration'), 10, 3600, 's')}
                  {num('refreshSec', t('perks.p.refresh'), 2, 120, 's')}
                  {num('arrivalSec', t('perks.p.arrival'), 0, 600, 's')}
                </div>
                <div className="field-row">
                  <span className="dim">{t('perks.p.iconVisibility')} :</span>
                  <select value={vis.mode} onChange={(e) => setParam('iconVisibility', { ...vis, mode: e.target.value })}>
                    {DRONE_ICON_VISIBILITY.map((m) => <option key={m} value={m}>{t(`perks.vis.${m}`)}</option>)}
                  </select>
                  {vis.mode === 'teams' &&
                    teams.map((tm) => (
                      <label key={tm.id}>
                        <input
                          type="checkbox"
                          checked={vis.teamIds.includes(tm.id)}
                          onChange={() => setParam('iconVisibility', { ...vis, teamIds: vis.teamIds.includes(tm.id) ? vis.teamIds.filter((x) => x !== tm.id) : [...vis.teamIds, tm.id] })}
                        />{' '}
                        {tm.name}
                      </label>
                    ))}
                </div>
              </>
            ) : perkId === 'flagLock' ? (
              <>
                <p className="hint">{t('perks.flagLockHint')}</p>
                <div className="field-row">{num('durationSec', t('perks.p.duration'), 10, 3600, 's')}</div>
              </>
            ) : perkId === 'flagAlarm' ? (
              <>
                <p className="hint">{t('perks.flagAlarmHint')}</p>
                <div className="field-row">
                  {num('radius', t('perks.p.radius'), 10, 500, 'm')}
                  {num('durationSec', t('perks.p.duration'), 10, 3600, 's')}
                </div>
              </>
            ) : perkId === 'radioIntercept' ? (
              <>
                <p className="hint">{t('perks.radioInterceptHint')}</p>
                <div className="field-row">
                  {num('radius', t('perks.p.radius'), 10, 2000, 'm')}
                  {num('durationSec', t('perks.p.duration'), 10, 3600, 's')}
                </div>
              </>
            ) : perkId === 'satellite' ? (
              <>
                <p className="hint">{t('perks.satelliteHint')}</p>
                <div className="field-row">
                  {num('durationSec', t('perks.p.duration'), 10, 3600, 's')}
                  {num('refreshSec', t('perks.p.refresh'), 2, 120, 's')}
                  {num('arrivalSec', t('perks.p.arrival'), 0, 600, 's')}
                </div>
              </>
            ) : (
              <div className="field-row">
                {num('radius', t('perks.p.radius'), 10, 2000, 'm')}
                {num('durationSec', t('perks.p.duration'), 10, 3600, 's')}
                <label>
                  <input type="checkbox" checked={!!d.params.notifyDroneOwner} onChange={(e) => setParam('notifyDroneOwner', e.target.checked)} /> {t('perks.p.notifyDroneOwner')}
                </label>
                <label>
                  <input type="checkbox" checked={!!d.params.disruptChat} onChange={(e) => setParam('disruptChat', e.target.checked)} /> {t('perks.p.disruptChat')}
                </label>
                <label>
                  <input type="checkbox" checked={!!d.params.jamMap} onChange={(e) => setParam('jamMap', e.target.checked)} /> {t('perks.p.jamMap')}
                </label>
              </div>
            )}
          </>
        )}
        <button type="submit" className="btn btn-primary" disabled={d.enabled && d.allowedLevels.length === 0}>{t('common.save')}</button>
      </fieldset>
    </form>
  );
}
