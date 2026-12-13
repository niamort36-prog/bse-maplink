import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FILL_PATTERNS, GRID_SIZE_MAX, GRID_SIZE_MIN, gridLetters, gridZoneProblem, LEVEL, ZONE_TYPE_COLORS, ZONE_TYPES, zoneTriggerSchema, type LiveMember, type LiveTeam, type Zone, type ZonePatch, type ZoneTrigger, type FillPattern } from '@bse/shared';
import { STROKES, strokeOf, strokeStyle, type Stroke } from '../objects/ObjectForm';
import { newId } from '../objects/outbox';
import { zoneGrid } from '../map/zonesLayer';
import { autoGridSize, GRID_SIZES } from './draw';

const LEVELS = [LEVEL.commander, LEVEL.captain, LEVEL.squadLeader, LEVEL.player];
const ALERT_FLAGS = ['orga', 'self', 'ownTeam', 'ownCommand', 'enemyTeams', 'enemyCommand'] as const;

interface Props {
  zone: Zone;
  teams: LiveTeam[];
  members: LiveMember[];
  readOnly: boolean;
  onSave: (patch: ZonePatch) => Promise<unknown>;
  onDelete: () => Promise<unknown>;
  onClose: () => void;
}

/** Édition d'une zone par l'orga (§3.3) : apparence, visibilité, déclencheurs. */
export function ZoneForm({ zone, teams, members, readOnly, onSave, onDelete, onClose }: Props) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(() => ({ name: zone.name, type: zone.type, style: zone.style, visibility: zone.visibility, triggers: zone.triggers }));
  const [busy, setBusy] = useState(false);
  const isGrid = draft.type === 'grid';
  // Un quadrillage n'a ni remplissage ni déclencheur : c'est un repère.
  const area = zone.shape !== 'line' && !isGrid;
  const ring = zone.geometry.type === 'Polygon' ? zone.geometry.coordinates[0]! : null;
  const gridError = gridZoneProblem({ ...zone, ...draft });
  const grid = isGrid && !gridError ? zoneGrid({ ...zone, ...draft }) : null;
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setStyle = (patch: Partial<Zone['style']>) => setDraft((d) => ({ ...d, style: { ...d.style, ...patch } }));
  const setTrigger = (i: number, patch: Partial<ZoneTrigger>) => setDraft((d) => ({ ...d, triggers: d.triggers.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const save = async () => {
    setBusy(true);
    try {
      await onSave({ name: draft.name, type: draft.type, style: draft.style, visibility: draft.visibility, triggers: draft.triggers });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="panel zone-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="topbar">
        <h3 style={{ margin: 0 }}>{t(`zones.shape.${zone.shape}`)}</h3>
        <button type="button" className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      <fieldset disabled={readOnly || busy}>
        <div className="field">
          <label htmlFor="zone-name">{t('zones.name')}</label>
          <input id="zone-name" value={draft.name} maxLength={60} required onChange={(e) => set({ name: e.target.value })} />
          <label className="check">
            <input type="checkbox" checked={draft.style.hideName} onChange={(e) => setStyle({ hideName: e.target.checked })} /> {t('zones.hideName')}
          </label>
        </div>
        <div className="field">
          <label htmlFor="zone-type">{t('zones.type')}</label>
          <select
            id="zone-type"
            value={draft.type}
            onChange={(e) => {
              const type = e.target.value as Zone['type'];
              // La couleur suit le type tant qu'on ne l'a pas choisie soi-même.
              const auto = draft.style.color.toUpperCase() === ZONE_TYPE_COLORS[draft.type].toUpperCase();
              setDraft((d) => {
                const style = auto ? { ...d.style, color: ZONE_TYPE_COLORS[type] } : d.style;
                if (type !== 'grid') return { ...d, type, style };
                return { ...d, type, triggers: [], style: { ...style, fillOpacity: 0, gridSize: style.gridSize ?? (ring ? autoGridSize(ring) : 100) } };
              });
            }}
          >
            {ZONE_TYPES.filter((x) => x !== 'grid' || zone.shape === 'rectangle').map((x) => <option key={x} value={x}>{t(`zones.types.${x}`)}</option>)}
          </select>
        </div>
        <div className="field-row">
          <label>
            {t('objects.color')} <input type="color" value={draft.style.color} onChange={(e) => setStyle({ color: e.target.value.toUpperCase() })} />
          </label>
          <label>
            {t('objects.width')} <input type="number" min={1} max={12} value={draft.style.width} onChange={(e) => setStyle({ width: Number(e.target.value) || 1 })} style={{ width: 60 }} />
          </label>
          <label>
            {t('objects.lineStyle')}{' '}
            <select value={strokeOf(draft.style)} onChange={(e) => setStyle(strokeStyle(e.target.value as Stroke))}>
              {STROKES.map((s) => <option key={s} value={s}>{t(`objects.stroke.${s}`)}</option>)}
            </select>
          </label>
          {area && (
            <label>
              {t('objects.fill')}{' '}
              <select value={draft.style.fillPattern ?? 'solid'} onChange={(e) => setStyle({ fillPattern: e.target.value as FillPattern })}>
                {FILL_PATTERNS.map((f) => <option key={f} value={f}>{t(`objects.fillKind.${f}`)}</option>)}
              </select>
            </label>
          )}
        </div>
        {area && (
          <div className="field">
            <label htmlFor="zone-fill">{t('zones.opacity', { p: Math.round(draft.style.fillOpacity * 100) })}</label>
            <input id="zone-fill" type="range" min={0} max={1} step={0.05} value={draft.style.fillOpacity} onChange={(e) => setStyle({ fillOpacity: Number(e.target.value) })} />
          </div>
        )}
        {isGrid && (
          <div className="field">
            <label htmlFor="zone-grid">{t('zones.gridSize')}</label>
            <input id="zone-grid" type="number" min={GRID_SIZE_MIN} max={GRID_SIZE_MAX} step={1} list="zone-grid-sizes" value={draft.style.gridSize ?? ''} onChange={(e) => setStyle({ gridSize: Math.round(Number(e.target.value)) || null })} />
            <datalist id="zone-grid-sizes">{GRID_SIZES.map((x) => <option key={x} value={x} />)}</datalist>
            {grid ? (
              <span className="hint">
                {t('zones.gridSummary', { cols: grid.layout.cols, rows: grid.layout.rows, first: 'A1', last: `${gridLetters(grid.layout.cols - 1)}${grid.layout.rows}` })}
              </span>
            ) : (
              gridError && <span className="error">{gridError}</span>
            )}
          </div>
        )}
        {zone.shape === 'circle' && (
          <div className="field">
            <label htmlFor="zone-radius">{t('zones.radius')}</label>
            <input id="zone-radius" type="number" min={1} max={50000} value={draft.style.radius ?? 10} onChange={(e) => setStyle({ radius: Number(e.target.value) || 1 })} />
          </div>
        )}

        <h4>{t('zones.visibility')}</h4>
        <div className="field-row">
          {(['all', 'teams', 'orga'] as const).map((m) => (
            <label key={m}>
              <input type="radio" name="zone-vis" checked={draft.visibility.mode === m} onChange={() => set({ visibility: { ...draft.visibility, mode: m } })} /> {t(`zones.vis.${m}`)}
            </label>
          ))}
        </div>
        {draft.visibility.mode === 'teams' && (
          <div className="field-row">
            {teams.map((tm) => (
              <label key={tm.id}>
                <input type="checkbox" checked={draft.visibility.teamIds.includes(tm.id)} onChange={() => set({ visibility: { ...draft.visibility, teamIds: toggle(draft.visibility.teamIds, tm.id) } })} />{' '}
                <span className="swatch" style={{ background: tm.color }} /> {tm.name}
              </label>
            ))}
          </div>
        )}

        {area && (
          <>
            <h4>{t('zones.triggers')}</h4>
            {draft.triggers.length === 0 && <p className="hint">{t('zones.noTrigger')}</p>}
            {draft.triggers.map((tr, i) => (
              <div key={tr.id} className="trigger-box">
                <div className="field-row">
                  <select aria-label={t('zones.when')} value={tr.on} onChange={(e) => setTrigger(i, { on: e.target.value as ZoneTrigger['on'] })}>
                    <option value="enter">{t('zones.on.enter')}</option>
                    <option value="exit">{t('zones.on.exit')}</option>
                  </select>
                  <select aria-label={t('zones.who')} value={tr.who.mode} onChange={(e) => setTrigger(i, { who: { ...tr.who, mode: e.target.value as ZoneTrigger['who']['mode'] } })}>
                    <option value="anyone">{t('zones.whoMode.anyone')}</option>
                    <option value="teams">{t('zones.whoMode.teams')}</option>
                    <option value="levels">{t('zones.whoMode.levels')}</option>
                  </select>
                  <button type="button" className="btn" onClick={() => set({ triggers: draft.triggers.filter((_, j) => j !== i) })}>{t('objects.delete')}</button>
                </div>
                {tr.who.mode === 'teams' && (
                  <div className="field-row">
                    {teams.map((tm) => (
                      <label key={tm.id}>
                        <input type="checkbox" checked={tr.who.teamIds.includes(tm.id)} onChange={() => setTrigger(i, { who: { ...tr.who, teamIds: toggle(tr.who.teamIds, tm.id) } })} /> {tm.name}
                      </label>
                    ))}
                  </div>
                )}
                {tr.who.mode === 'levels' && (
                  <div className="field-row">
                    {LEVELS.map((l) => (
                      <label key={l}>
                        <input type="checkbox" checked={tr.who.levels.includes(l)} onChange={() => setTrigger(i, { who: { ...tr.who, levels: toggle(tr.who.levels, l) } })} /> {t(`zones.level.${l}`)}
                      </label>
                    ))}
                  </div>
                )}
                <div className="field-row" aria-label={t('zones.alerted')}>
                  <span className="dim">{t('zones.alerted')} :</span>
                  {ALERT_FLAGS.map((f) => (
                    <label key={f}>
                      <input type="checkbox" checked={tr.alert[f]} onChange={(e) => setTrigger(i, { alert: { ...tr.alert, [f]: e.target.checked } })} /> {t(`zones.alert.${f}`)}
                    </label>
                  ))}
                </div>
                <div className="field-row">
                  <select
                    aria-label={t('zones.alertPerson')}
                    value=""
                    onChange={(e) => e.target.value && setTrigger(i, { alert: { ...tr.alert, membershipIds: [...tr.alert.membershipIds, e.target.value] } })}
                  >
                    <option value="">{t('zones.alertPerson')}…</option>
                    {members.filter((m) => !tr.alert.membershipIds.includes(m.membershipId)).map((m) => (
                      <option key={m.membershipId} value={m.membershipId}>{m.callsign || m.nickname}</option>
                    ))}
                  </select>
                  {tr.alert.membershipIds.map((id) => {
                    const m = members.find((x) => x.membershipId === id);
                    return (
                      <button key={id} type="button" className="btn chip" onClick={() => setTrigger(i, { alert: { ...tr.alert, membershipIds: tr.alert.membershipIds.filter((x) => x !== id) } })}>
                        {m ? m.callsign || m.nickname : '?'} ✕
                      </button>
                    );
                  })}
                </div>
                <div className="field">
                  <label htmlFor={`msg-${tr.id}`}>{t('zones.message')}</label>
                  <input id={`msg-${tr.id}`} value={tr.message} maxLength={200} onChange={(e) => setTrigger(i, { message: e.target.value })} />
                  <span className="hint">{t('zones.messageVars')}</span>
                </div>
                <div className="field-row">
                  <label>
                    {t('zones.dwell')} <input type="number" min={0} max={600} value={tr.dwellSeconds} onChange={(e) => setTrigger(i, { dwellSeconds: Math.max(0, Number(e.target.value) || 0) })} style={{ width: 70 }} /> s
                  </label>
                  <label>
                    {t('zones.cooldown')} <input type="number" min={0} max={3600} value={tr.cooldownSeconds} onChange={(e) => setTrigger(i, { cooldownSeconds: Math.max(0, Number(e.target.value) || 0) })} style={{ width: 70 }} /> s
                  </label>
                </div>
              </div>
            ))}
            {draft.triggers.length < 10 && (
              <button type="button" className="btn" onClick={() => set({ triggers: [...draft.triggers, zoneTriggerSchema.parse({ id: newId(), on: 'enter' })] })}>
                + {t('zones.addTrigger')}
              </button>
            )}
          </>
        )}
        <div className="row-actions" style={{ marginTop: 12 }}>
          <button type="submit" className="btn btn-primary" disabled={!!gridError}>{t('common.save')}</button>
          <button type="button" className="btn" onClick={() => confirm(t('zones.deleteConfirm', { name: zone.name })) && void onDelete()}>{t('objects.delete')}</button>
        </div>
      </fieldset>
    </form>
  );
}
