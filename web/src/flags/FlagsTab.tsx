import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { Map as MlMap, MapMouseEvent } from 'maplibre-gl';
import { LEVEL, type Flag, type FlagPatch, type FlagRules, type FlagTag, type Game, type Team } from '@bse/shared';
import { api, flagQrUrl } from '../api/client';
import { useSettings } from '../state/settings';
import { TacticalMap } from '../map/TacticalMap';
import { useFlagsLayer } from '../map/flagsLayer';
import { QrCode } from '../ui/QrCode';
import { Icon } from '../ui/Icon';
import { useAsync } from '../ui/useAsync';
import { useFlags } from './useFlags';

type Run = (fn: () => Promise<unknown>) => Promise<void>;
const NO_LOCKS = new Set<string>();
const LEVELS = [LEVEL.commander, LEVEL.captain, LEVEL.squadLeader, LEVEL.player];

/**
 * Règles du mode (D72) : grades qui capturent, grades dont la présence bloque
 * une capture adverse, délai de capture et diamètre de la zone.
 */
function FlagRulesEditor({ rules, disabled, onChange }: { rules: FlagRules; disabled: boolean; onChange: (r: FlagRules) => void }) {
  const { t } = useTranslation();
  const levels = (key: 'captureLevels' | 'contestLevels') => (
    <div className="field-row">
      <span className="dim">{t(`flags.rules.${key}`)} :</span>
      {LEVELS.map((l) => (
        <label key={l}>
          <input
            type="checkbox"
            checked={rules[key].includes(l)}
            disabled={disabled || (rules[key].length === 1 && rules[key].includes(l))}
            onChange={() => onChange({ ...rules, [key]: rules[key].includes(l) ? rules[key].filter((x) => x !== l) : [...rules[key], l].sort() })}
          />{' '}
          {t(`zones.level.${l}`)}
        </label>
      ))}
    </div>
  );
  const delay = rules.captureDelay;
  const num = (key: 'durationSec' | 'diameter', min: number, max: number) => (
    <label className="field">
      <span>{t(`flags.rules.${key}`)}</span>
      <input
        key={delay[key]}
        type="number"
        min={min}
        max={max}
        defaultValue={delay[key]}
        disabled={disabled || !delay.enabled}
        onBlur={(e) => {
          const v = Math.min(max, Math.max(min, Math.round(Number(e.target.value) || delay[key])));
          if (v !== delay[key]) onChange({ ...rules, captureDelay: { ...delay, [key]: v } });
          else e.target.value = String(v);
        }}
      />
    </label>
  );
  return (
    <div className="stack">
      <h3 style={{ margin: 0 }}>{t('flags.rules.title')}</h3>
      {levels('captureLevels')}
      <label className="field-row">
        <input type="checkbox" checked={delay.enabled} disabled={disabled} onChange={(e) => onChange({ ...rules, captureDelay: { ...delay, enabled: e.target.checked } })} /> {t('flags.rules.delay')}
      </label>
      <p className="hint" style={{ margin: 0 }}>{t('flags.rules.delayHint')}</p>
      {delay.enabled && (
        <>
          <div className="field-row">
            {num('durationSec', 5, 1800)}
            {num('diameter', 5, 500)}
          </div>
          {levels('contestLevels')}
        </>
      )}
    </div>
  );
}

/**
 * Modes de jeu (D71) : l'orga active la capture de drapeaux, pose ses
 * drapeaux sur la carte (dès le brouillon), donne à chacun son équipe de
 * départ, ses conditions et son QR. Les QR sont à son compte : imprimés une
 * fois, ils resservent dans ses autres parties.
 */
export function FlagsTab({ game, teams, readOnly, run, onSaved }: { game: Game; teams: Team[]; readOnly: boolean; run: Run; onSaved: (g: Game) => void }) {
  const { t } = useTranslation();
  const basemap = useSettings((s) => s.basemap);
  const [map, setMap] = useState<MlMap | null>(null);
  const [placing, setPlacing] = useState<{ kind: 'new' } | { kind: 'move'; id: string } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const flags = useFlags({ socket: null, gameId: game.id, as: 'orga' });
  const tags = useAsync(() => api<FlagTag[]>(`/games/${game.id}/flag-tags`), [game.id]);
  const enabled = game.modes.includes('flags');
  const frozen = readOnly || game.status === 'ended';
  const colors = useMemo(() => new Map(teams.map((tm) => [tm.id, tm.color])), [teams]);
  const viewer = useMemo(() => ({ teamId: null, colors }), [colors]);
  useFlagsLayer(
    map,
    flags.flags,
    viewer,
    NO_LOCKS,
    (id) => {
      setSelected(id);
      document.getElementById(`flag-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    },
    { captures: [], zoneDiameter: enabled && game.flagRules.captureDelay.enabled ? game.flagRules.captureDelay.diameter : null },
  );

  // Placement : le prochain clic sur la carte pose (ou déplace) le drapeau.
  useEffect(() => {
    if (!map || !placing) return;
    map.getCanvas().style.cursor = 'crosshair';
    const click = (e: MapMouseEvent) => {
      const position: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      setPlacing(null);
      void run(async () => {
        if (placing.kind === 'move') await flags.update(placing.id, { position });
        else await flags.create({ name: nextName(flags.flags.map((f) => f.name), (n) => t('flags.defaultName', { n })), position });
      });
    };
    map.once('click', click);
    return () => {
      map.off('click', click);
      map.getCanvas().style.cursor = '';
    };
  }, [map, placing, flags, run]);

  const toggleMode = (on: boolean) =>
    run(async () => onSaved(await api<Game>(`/games/${game.id}`, { method: 'PATCH', body: { modes: on ? [...new Set([...game.modes, 'flags'])] : game.modes.filter((m) => m !== 'flags') } })));
  const patch = (id: string, body: FlagPatch) => run(() => flags.update(id, body));
  const newTag = (f: Flag) =>
    run(async () => {
      const tag = await api<FlagTag>(`/games/${game.id}/flag-tags`, { method: 'POST', body: { name: f.name } });
      tags.reload();
      await flags.update(f.id, { tagId: tag.id });
    });
  const deleteTag = (tag: FlagTag) => {
    if (!confirm(t('flags.deleteQrConfirm', { name: tag.name }))) return;
    void run(async () => {
      await api(`/games/${game.id}/flag-tags/${tag.id}`, { method: 'DELETE' });
      tags.reload();
      await flags.refresh();
    });
  };
  const print = () => {
    setPrinting(true);
    setTimeout(() => {
      window.print();
      setPrinting(false);
    }, 400);
  };

  const tagList = tags.data ?? [];
  const usedBy = new Map(flags.flags.filter((f) => f.tagId).map((f) => [f.tagId!, f]));

  return (
    <div className="stack">
      <section className="panel stack">
        <h2 style={{ margin: 0 }}>{t('flags.modesTitle')}</h2>
        <label className="field-row">
          <input type="checkbox" checked={enabled} disabled={readOnly} onChange={(e) => void toggleMode(e.target.checked)} /> <Icon name="flag" /> {t('flags.modeFlags')}
        </label>
        <p className="hint">{t('flags.modeHint')}</p>
        {enabled && (
          <FlagRulesEditor
            rules={game.flagRules}
            disabled={readOnly}
            onChange={(flagRules) => void run(async () => onSaved(await api<Game>(`/games/${game.id}`, { method: 'PATCH', body: { flagRules } })))}
          />
        )}
      </section>

      <div className="live-console">
        <div className="live-map panel" style={{ padding: 0 }}>
          <TacticalMap basemap={basemap} bounds={game.bounds} fitToBounds onReady={setMap} />
          {placing && <div className="map-toast" role="status">{t(placing.kind === 'new' ? 'flags.placeHint' : 'flags.moveHint')}</div>}
        </div>
        <div className="live-side">
          <section className="panel stack">
            <div className="topbar">
              <h3 style={{ margin: 0 }}>{t('flags.title')} ({flags.flags.length})</h3>
              <button className="btn btn-primary" disabled={frozen} aria-pressed={placing?.kind === 'new'} onClick={() => setPlacing(placing ? null : { kind: 'new' })}>
                <Icon name="flag" /> {t('flags.place')}
              </button>
            </div>
            {!enabled && flags.flags.length > 0 && <p className="hint">{t('flags.modeOffHint')}</p>}
            {flags.flags.length === 0 && <p className="hint">{t('flags.empty')}</p>}
            <ul className="rows">
              {flags.flags.map((f) => (
                <li key={f.id} id={`flag-${f.id}`} className="stack flag-row" data-selected={selected === f.id} onClick={() => setSelected(f.id)}>
                  <div className="field-row">
                    <span style={{ color: f.ownerTeamId ? colors.get(f.ownerTeamId) : undefined }}><Icon name="flag" /></span>
                    <input
                      key={f.name}
                      defaultValue={f.name}
                      maxLength={40}
                      disabled={frozen}
                      aria-label={t('flags.name')}
                      onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== f.name && void patch(f.id, { name: e.target.value.trim() })}
                    />
                    <button className="btn" disabled={frozen} onClick={() => setPlacing({ kind: 'move', id: f.id })}>{t('flags.move')}</button>
                    <button className="btn" onClick={() => map?.easeTo({ center: f.position, zoom: Math.max(map.getZoom(), 16) })}>{t('flags.locate')}</button>
                  </div>
                  <div className="field-row">
                    <label>
                      {t('flags.owner')}{' '}
                      <select value={f.ownerTeamId ?? ''} disabled={frozen} onChange={(e) => void patch(f.id, { ownerTeamId: e.target.value || null })}>
                        <option value="">{t('flags.neutral')}</option>
                        {teams.map((tm) => <option key={tm.id} value={tm.id}>{tm.name}</option>)}
                      </select>
                    </label>
                    <label>
                      <input type="checkbox" checked={f.orgaLocked} disabled={frozen} onChange={(e) => void patch(f.id, { orgaLocked: e.target.checked })} /> <Icon name="lock" /> {t('flags.lock')}
                    </label>
                  </div>
                  {flags.flags.length > 1 && (
                    <details className="fold">
                      <summary>
                        {t('flags.conditions')}
                        {f.prerequisites.flagIds.length > 0 && ` : ${f.prerequisites.flagIds.map((id) => flags.flags.find((x) => x.id === id)?.name).filter(Boolean).join(', ')}`}
                      </summary>
                      <p className="hint">{t('flags.conditionsHint')}</p>
                      <div className="field-row">
                        {flags.flags
                          .filter((o) => o.id !== f.id)
                          .map((o) => (
                            <label key={o.id}>
                              <input
                                type="checkbox"
                                disabled={frozen}
                                checked={f.prerequisites.flagIds.includes(o.id)}
                                onChange={(e) =>
                                  void patch(f.id, {
                                    prerequisites: {
                                      mode: f.prerequisites.mode,
                                      flagIds: e.target.checked ? [...f.prerequisites.flagIds, o.id] : f.prerequisites.flagIds.filter((x) => x !== o.id),
                                    },
                                  })
                                }
                              />{' '}
                              {o.name}
                            </label>
                          ))}
                      </div>
                      {f.prerequisites.flagIds.length > 1 && (
                        <select value={f.prerequisites.mode} disabled={frozen} onChange={(e) => void patch(f.id, { prerequisites: { ...f.prerequisites, mode: e.target.value as 'all' | 'any' } })}>
                          <option value="all">{t('flags.modeAll')}</option>
                          <option value="any">{t('flags.modeAny')}</option>
                        </select>
                      )}
                    </details>
                  )}
                  <div className="field-row">
                    <label>
                      <Icon name="qr" /> {t('flags.qr')}{' '}
                      <select value={f.tagId ?? ''} disabled={frozen} onChange={(e) => void patch(f.id, { tagId: e.target.value || null })}>
                        <option value="">{t('flags.noQrOption')}</option>
                        {tagList.map((tag) => (
                          <option key={tag.id} value={tag.id} disabled={usedBy.has(tag.id) && usedBy.get(tag.id)!.id !== f.id}>
                            {tag.name} · {tag.code}
                          </option>
                        ))}
                      </select>
                    </label>
                    {!f.tagId && <button className="btn" disabled={frozen} onClick={() => void newTag(f)}>{t('flags.newQr')}</button>}
                    <button
                      className="btn btn-danger"
                      disabled={frozen}
                      onClick={() => confirm(t('flags.deleteConfirm', { name: f.name })) && void run(() => flags.remove(f.id))}
                      aria-label={t('common.delete')}
                    >
                      <Icon name="trash" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="panel stack">
            <div className="topbar">
              <h3 style={{ margin: 0 }}>{t('flags.qrTitle')} ({tagList.length})</h3>
              {tagList.length > 0 && <button className="btn" onClick={print}>{t('flags.printQr')}</button>}
            </div>
            <p className="hint">{t('flags.qrHint')}</p>
            <ul className="rows">
              {tagList.map((tag) => (
                <li key={tag.id} className="row">
                  <div>
                    <strong>{tag.name}</strong> <span className="data dim">{tag.code}</span>
                    {usedBy.has(tag.id) && <div className="hint">{t('flags.usedBy', { name: usedBy.get(tag.id)!.name })}</div>}
                  </div>
                  <button className="btn" onClick={() => deleteTag(tag)} aria-label={t('common.delete')}><Icon name="trash" /></button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      {printing &&
        createPortal(
          <div className="print-sheet">
            {tagList.map((tag) => (
              <div key={tag.id} className="print-card">
                <QrCode value={flagQrUrl(tag.code)} size={200} />
                <strong>{usedBy.get(tag.id)?.name ?? tag.name}</strong>
                <span>{t('flags.printHint', { code: tag.code })}</span>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}

/** « Drapeau 1 », « Drapeau 2 »… : premier numéro libre. */
function nextName(names: readonly string[], label: (n: number) => string): string {
  for (let i = 1; ; i++) {
    const n = label(i);
    if (!names.includes(n)) return n;
  }
}
