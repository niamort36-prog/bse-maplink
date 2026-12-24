import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_PERK_LEVELS, DRONE_ICON_VISIBILITY, LEVEL, PERK_IDS, perkParams, type CommandRules, type Game, type PerkGrant, type PerkId, type Team } from '@bse/shared';
import { api } from '../api/client';
import { useCommand } from '../command/useCommand';
import { Icon, perkIcon } from '../ui/Icon';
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
  const reload = () => api<{ grants: PerkGrant[] }>(`/games/${gameId}/perks`).then((r) => setGrants(r.grants), () => setGrants([]));
  useEffect(() => void reload(), [gameId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Changements pas encore enregistrés, par équipe et par perk.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [open, setOpen] = useState<PerkId | 'command'>('drone');
  const grantOf = (teamId: string, perkId: PerkId) => grants?.find((g) => g.teamId === teamId && g.perkId === perkId);
  const draftFor = (teamId: string, perkId: PerkId) => drafts[`${teamId}/${perkId}`] ?? draftOf(perkId, grantOf(teamId, perkId));
  const setDraft = (teamId: string, perkId: PerkId, d: Draft) => {
    const same = JSON.stringify(d) === JSON.stringify(draftOf(perkId, grantOf(teamId, perkId)));
    setDrafts(({ [`${teamId}/${perkId}`]: _old, ...rest }) => (same ? rest : { ...rest, [`${teamId}/${perkId}`]: d }));
  };
  const dirty = Object.entries(drafts);
  const save = () =>
    run(async () => {
      try {
        for (const [key, d] of dirty) {
          const [teamId, perkId] = key.split('/');
          const url = `/games/${gameId}/teams/${teamId}/perks/${perkId}`;
          if (!d.enabled) await api(url, { method: 'DELETE' });
          else await api(url, { method: 'PUT', body: { uses: d.uses === '' ? null : Number(d.uses), allowedLevels: d.allowedLevels, cooldownSec: d.cooldownSec, params: d.params } });
        }
        setDrafts({});
      } finally {
        await reload();
      }
    });

  if (!grants) return <p className="dim">{t('common.loading')}</p>;
  if (teams.length === 0) return <p className="dim">{t('console.noTeams')}</p>;
  return (
    <div className="perks-grid">
      <section className="panel perk-list">
        <div className="perk-line perk-line-head">
          <h2><Icon name="perks" /> {t('perks.title')}</h2>
          {teams.map((tm) => <span key={tm.id} className="swatch" style={{ background: tm.color }} title={tm.name} />)}
        </div>
        {PERK_IDS.map((perkId) => (
          <div key={perkId} className="perk-line" data-open={open === perkId || undefined}>
            <button type="button" className="link-button" aria-pressed={open === perkId} onClick={() => setOpen(perkId)}>
              <Icon name={perkIcon(perkId)} size={22} /> <strong>{t(`perks.ids.${perkId}`)}</strong>
            </button>
            {teams.map((tm) => {
              const d = draftFor(tm.id, perkId);
              return (
                <input
                  key={tm.id}
                  type="checkbox"
                  checked={d.enabled}
                  disabled={readOnly}
                  aria-label={`${t(`perks.ids.${perkId}`)} : ${tm.name}`}
                  onChange={(e) => {
                    setOpen(perkId);
                    setDraft(tm.id, perkId, { ...d, enabled: e.target.checked });
                  }}
                />
              );
            })}
          </div>
        ))}
        <div className="perk-line" data-open={open === 'command' || undefined}>
          <button type="button" className="link-button" aria-pressed={open === 'command'} onClick={() => setOpen('command')}>
            <Icon name="ranks" size={22} /> <strong>{t('command.mode')}</strong>
          </button>
        </div>
      </section>
      {open === 'command' ? (
        <CommandPanel
          rules={game.commandRules}
          state={command.state}
          teams={teams}
          readOnly={readOnly}
          onRules={(r) => void saveCommand(r)}
          onAdjust={(teamId, delta, note) => void run(() => command.adjust(teamId, delta, note))}
        />
      ) : (
        <section className="panel">
          <h2 className="perk-title"><Icon name={perkIcon(open)} size={30} /> {t(`perks.ids.${open}`)}</h2>
          <p className="hint">{t(`perks.${open}Hint`)}</p>
          <div className="perk-teams">
            {teams.map((tm) => (
              <GrantCard
                key={tm.id}
                team={tm}
                perkId={open}
                used={grantOf(tm.id, open)?.used ?? null}
                d={draftFor(tm.id, open)}
                teams={teams}
                readOnly={readOnly}
                onChange={(d) => setDraft(tm.id, open, d)}
              />
            ))}
          </div>
          <p className="hint">{t('perks.tabHint')}</p>
        </section>
      )}
      {dirty.length > 0 && (
        <div className="save-bar">
          <span>{t('console.unsaved', { count: dirty.length })}</span>
          <button type="button" className="btn" onClick={() => setDrafts({})}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={dirty.some(([, d]) => d.enabled && d.allowedLevels.length === 0)} onClick={() => void save()}>
            <Icon name="check" /> {t('common.save')}
          </button>
        </div>
      )}
    </div>
  );
}

/** Un perk pour une équipe : accordé ou non, combien, à qui, et ses réglages propres. */
function GrantCard({ team, perkId, used, d, teams, readOnly, onChange }: { team: Team; perkId: PerkId; used: number | null; d: Draft; teams: Team[]; readOnly: boolean; onChange: (d: Draft) => void }) {
  const { t } = useTranslation();
  const set = (patch: Partial<Draft>) => onChange({ ...d, ...patch });
  const setParam = (key: string, value: unknown) => set({ params: { ...d.params, [key]: value } });
  const num = (key: string, label: string, min: number, max: number, unit: string) => (
    <label className="field">
      <span>{label} ({unit})</span>
      <input type="number" min={min} max={max} value={Number(d.params[key])} onChange={(e) => setParam(key, Number(e.target.value) || min)} />
    </label>
  );
  const flag = (key: string) => (
    <label className="check">
      <input type="checkbox" checked={!!d.params[key]} onChange={(e) => setParam(key, e.target.checked)} /> {t(`perks.p.${key}`)}
    </label>
  );
  const vis = (d.params.iconVisibility ?? { mode: 'own', teamIds: [] }) as { mode: string; teamIds: string[] };

  return (
    <fieldset className="perk-team" disabled={readOnly}>
      <label className="perk-team-head">
        <span className="swatch" style={{ background: team.color }} /> <strong>{team.name}</strong>
        {used !== null && <span className="dim small">{t('perks.usedCount', { count: used })}</span>}
        <input type="checkbox" className="switch" checked={d.enabled} aria-label={`${t(`perks.ids.${perkId}`)} : ${team.name}`} onChange={(e) => set({ enabled: e.target.checked })} />
      </label>
      {d.enabled && (
        <>
          <div className="perk-fields">
            <label className="field">
              <span>{t('perks.uses')}</span>
              <input type="number" min={0} max={999} placeholder="∞" value={d.uses} onChange={(e) => set({ uses: e.target.value })} />
            </label>
            <label className="field">
              <span>{t('perks.cooldown')} (s)</span>
              <input type="number" min={0} max={7200} value={d.cooldownSec} onChange={(e) => set({ cooldownSec: Math.max(0, Number(e.target.value) || 0) })} />
            </label>
            {perkId === 'drone' && num('diameter', t('perks.p.diameter'), 20, 4000, 'm')}
            {perkId === 'flagAlarm' && num('radius', t('perks.p.radius'), 10, 500, 'm')}
            {(perkId === 'radioIntercept' || perkId === 'jammer') && num('radius', t('perks.p.radius'), 10, 2000, 'm')}
            {num('durationSec', t('perks.p.duration'), 10, 3600, 's')}
            {(perkId === 'drone' || perkId === 'satellite') && num('refreshSec', t('perks.p.refresh'), 2, 120, 's')}
            {(perkId === 'drone' || perkId === 'satellite') && num('arrivalSec', t('perks.p.arrival'), 0, 600, 's')}
          </div>
          {perkId === 'drone' && (
            <label className="field">
              <span>{t('perks.p.iconVisibility')}</span>
              <select value={vis.mode} onChange={(e) => setParam('iconVisibility', { ...vis, mode: e.target.value })}>
                {DRONE_ICON_VISIBILITY.map((m) => <option key={m} value={m}>{t(`perks.vis.${m}`)}</option>)}
              </select>
            </label>
          )}
          {perkId === 'drone' && vis.mode === 'teams' && (
            <div className="field-row">
              {teams.map((tm) => (
                <label key={tm.id} className="check">
                  <input
                    type="checkbox"
                    checked={vis.teamIds.includes(tm.id)}
                    onChange={() => setParam('iconVisibility', { ...vis, teamIds: vis.teamIds.includes(tm.id) ? vis.teamIds.filter((x) => x !== tm.id) : [...vis.teamIds, tm.id] })}
                  />{' '}
                  {tm.name}
                </label>
              ))}
            </div>
          )}
          {perkId === 'jammer' && <div className="stack-tight">{flag('notifyDroneOwner')}{flag('disruptChat')}{flag('jamMap')}</div>}
          <span className="field-title">{t('perks.allowed')}</span>
          <div className="tokens">
            {LEVELS.map((l) => (
              <button
                key={l}
                type="button"
                className="token"
                aria-pressed={d.allowedLevels.includes(l)}
                onClick={() => set({ allowedLevels: d.allowedLevels.includes(l) ? d.allowedLevels.filter((x) => x !== l) : [...d.allowedLevels, l].sort() })}
              >
                {t(`zones.level.${l}`)}
              </button>
            ))}
          </div>
        </>
      )}
    </fieldset>
  );
}
