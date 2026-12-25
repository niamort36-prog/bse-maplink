import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { Map as MlMap, MapMouseEvent } from 'maplibre-gl';
import { GAME_MODES, LEVEL, ZONE_TYPE_COLORS, type GameMode, type EscortRules, type RushRules, type BrRules, type Member, type ZoneShape, type Flag, type FlagPatch, type FlagRules, type FlagTag, type Game, type Team, type Zone } from '@bse/shared';
import { api, flagQrUrl } from '../api/client';
import { useSettings } from '../state/settings';
import { TacticalMap } from '../map/TacticalMap';
import { useFlagsLayer } from '../map/flagsLayer';
import { QrCode } from '../ui/QrCode';
import { Icon, type IconName } from '../ui/Icon';
import { Choice, ModePanel } from '../console/mode-ui';
import { useAsync } from '../ui/useAsync';
import { useFlags } from './useFlags';
import { CaptureOrder, FlagConditions } from './FlagConditions';
import { ScorePanel } from './ScoreBoard';
import { useZones } from '../zones/useZones';
import { ZoneDrawer } from '../zones/ZoneDrawer';
import { useZonesLayer } from '../map/zonesLayer';
import { useEscortLayer } from '../map/escortLayer';
import { useEscort } from '../escort/useEscort';
import { EscortEditor, EscortStatus } from '../escort/EscortEditor';
import { useRush } from '../rush/useRush';
import { RushEditor, RushStatus } from '../rush/RushPanels';
import { arrowNames, frontOf } from './model';
import { FrontZoneFields } from '../rush/FrontZoneFields';
import { useRushLayer } from '../map/rushLayer';
import { useBr } from '../br/useBr';
import { BrEditor, BrStatus } from '../br/BrPanels';
import { useBrLayer } from '../map/brLayer';

type Run = (fn: () => Promise<unknown>) => Promise<void>;
const MODE_ICONS: Record<GameMode, IconName> = { flags: 'flag', escort: 'pin', rush: 'chevrons', br: 'ring' };
const NO_LOCKS = new Set<string>();
const NO_FLAGS: Flag[] = [];
const LEVELS = [LEVEL.commander, LEVEL.captain, LEVEL.squadLeader, LEVEL.player];

/**
 * Règles du mode (D72) : grades qui capturent, grades dont la présence bloque
 * une capture adverse, délai de capture et diamètre de la zone.
 */
function FlagRulesEditor({ rules, zones, disabled, onChange }: { rules: FlagRules; zones: readonly Zone[]; disabled: boolean; onChange: (r: FlagRules) => void }) {
  const { t } = useTranslation();
  const levels = (key: 'captureLevels' | 'contestLevels') => (
    <div>
      <span className="field-title">{t(`flags.rules.${key}`)}</span>
      <div className="tokens">
        {LEVELS.map((l) => {
          const on = rules[key].includes(l);
          return (
            <button key={l} type="button" className="token" aria-pressed={on} disabled={disabled || (on && rules[key].length === 1)} onClick={() => onChange({ ...rules, [key]: on ? rules[key].filter((x) => x !== l) : [...rules[key], l].sort() })}>
              {t(`zones.level.${l}`)}
            </button>
          );
        })}
      </div>
    </div>
  );
  const delay = rules.captureDelay;
  const num = (key: 'durationSec' | 'diameter', min: number, max: number) => (
    <label className="rule">
      {t(`flags.rules.${key}`)}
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
    <ModePanel icon="gear" title={t('flags.rules.title')}>
      {levels('captureLevels')}
      <label className="rule-switch">
        <input type="checkbox" className="switch" checked={delay.enabled} disabled={disabled} onChange={(e) => onChange({ ...rules, captureDelay: { ...delay, enabled: e.target.checked } })} /> {t('flags.rules.delay')}
      </label>
      <p className="hint">{t('flags.rules.delayHint')}</p>
      {delay.enabled && (
        <>
          {num('durationSec', 5, 1800)}
          {num('diameter', 5, 500)}
          {levels('contestLevels')}
        </>
      )}
      <label className="rule-switch">
        <input type="checkbox" className="switch" checked={rules.frontLine} disabled={disabled} onChange={(e) => onChange({ ...rules, frontLine: e.target.checked })} /> {t('flags.rules.frontLine')}
      </label>
      <p className="hint">{t('flags.rules.frontLineHint')}</p>
      {rules.frontLine && <FrontZoneFields value={rules} zones={zones} disabled={disabled} onChange={(v) => onChange({ ...rules, ...v })} />}
    </ModePanel>
  );
}

/**
 * Calcul des points (D76) : points de tenue par défaut, valeur par drapeau et
 * bonus de prise au choix ; fins de partie combinables (score, tous les
 * drapeaux, temps de jeu) ; à la victoire, prévenir ou terminer.
 */
function ScoringEditor({ rules, disabled, onChange }: { rules: FlagRules; disabled: boolean; onChange: (r: FlagRules) => void }) {
  const { t } = useTranslation();
  const sc = rules.scoring;
  const set = (patch: Partial<FlagRules['scoring']>) => onChange({ ...rules, scoring: { ...sc, ...patch } });
  /** Champ numérique ; vide = réglage désactivé (null) quand `optional`. */
  const num = (key: 'holdPointsPerMin' | 'captureBonus' | 'target' | 'timeLimitMin', min: number, max: number, optional = false) => (
    <label className="rule">
      {t(`flags.scoring.${key}`)}
      <input
        key={String(sc[key])}
        type="number"
        min={min}
        max={max}
        step={key === 'holdPointsPerMin' ? 0.5 : 1}
        defaultValue={sc[key] ?? ''}
        placeholder={optional ? t('flags.scoring.none') : undefined}
        disabled={disabled}
        onBlur={(e) => {
          const raw = e.target.value.trim();
          const v = raw === '' && optional ? null : Math.min(max, Math.max(min, key === 'holdPointsPerMin' ? Number(raw) || 0 : Math.round(Number(raw) || 0)));
          if (v !== sc[key]) set({ [key]: v } as Partial<FlagRules['scoring']>);
          else e.target.value = v === null ? '' : String(v);
        }}
      />
    </label>
  );
  return (
    <ModePanel icon="whistle" title={t('flags.scoring.title')}>
      <label className="rule-switch">
        <input type="checkbox" className="switch" checked={sc.enabled} disabled={disabled} onChange={(e) => set({ enabled: e.target.checked })} /> {t('flags.scoring.enabled')}
      </label>
      <p className="hint">{t('flags.scoring.hint')}</p>
      {sc.enabled && (
        <>
          {num('holdPointsPerMin', 0, 1000)}
          {num('captureBonus', 0, 100_000)}
          <label className="rule-switch">
            <input type="checkbox" className="switch" checked={sc.useFlagValues} disabled={disabled} onChange={(e) => set({ useFlagValues: e.target.checked })} /> {t('flags.scoring.useFlagValues')}
          </label>
          <span className="field-title">{t('flags.scoring.endTitle')}</span>
          {num('target', 1, 1_000_000, true)}
          {num('timeLimitMin', 1, 1440, true)}
          <label className="rule-switch">
            <input type="checkbox" className="switch" checked={sc.allFlagsWin} disabled={disabled} onChange={(e) => set({ allFlagsWin: e.target.checked })} /> {t('flags.scoring.allFlagsWin')}
          </label>
          <Choice
            label={t('flags.scoring.onVictory')}
            value={sc.onVictory}
            disabled={disabled}
            options={[{ value: 'notify', text: t('br.victoryNotify') }, { value: 'end', text: t('br.victoryEnd') }]}
            onChange={(onVictory) => set({ onVictory })}
          />
          <p className="hint">{t('flags.scoring.endHint')}</p>
        </>
      )}
    </ModePanel>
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
  // Mode ouvert (le premier actif d'abord) ; la carte reste commune à tous.
  const [modeTab, setModeTab] = useState<GameMode>(() => {
    const saved = sessionStorage.getItem(`bse.modeTab.${game.id}`) as GameMode | null;
    return saved && GAME_MODES.includes(saved) ? saved : (GAME_MODES.find((m) => game.modes.includes(m)) ?? 'flags');
  });
  const flags = useFlags({ socket: null, gameId: game.id, as: 'orga' });
  const tags = useAsync(() => api<FlagTag[]>(`/games/${game.id}/flag-tags`), [game.id]);
  const zones = useZones({ socket: null, gameId: game.id, as: 'orga' });
  const enabled = game.modes.includes('flags');
  const frozen = readOnly || game.status === 'ended';
  const colors = useMemo(() => new Map(teams.map((tm) => [tm.id, tm.color])), [teams]);
  const viewer = useMemo(() => ({ teamId: null, colors, names: arrowNames(teams, t('flags.arrowAll')) }), [colors, teams, t]);
  useFlagsLayer(
    map,
    enabled || modeTab === 'flags' ? flags.flags : NO_FLAGS,
    viewer,
    NO_LOCKS,
    setSelected,
    { captures: [], zoneDiameter: enabled && game.flagRules.captureDelay.enabled ? game.flagRules.captureDelay.diameter : null, front: enabled && game.flagRules.frontLine, ...frontOf(game.flagRules, zones.zones) },
  );

  // La fiche ouverte (depuis la liste, la carte ou une pose) vient en vue sous la carte.
  useEffect(() => {
    if (selected) void document.getElementById(`flag-${selected}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected]);

  // Escorte (D77) : zones de la partie (tracées ici ou dans la vue live), état, joueurs à désigner.
  const escortOn = game.modes.includes('escort');
  const escort = useEscort({ socket: null, gameId: game.id, as: 'orga' });
  const members = useAsync(() => api<Member[]>(`/games/${game.id}/members`), [game.id]);
  const [drawingZone, setDrawingZone] = useState<ZoneShape | null>(null);
  /** Mode qui a demandé le tracé : la zone tracée y entre en étape ou en secteur. */
  const [drawFor, setDrawFor] = useState<'escort' | 'rush' | 'br'>('escort');
  /** Battle Royale (D99) : taille des carrés du quadrillage en cours de tracé, centre à placer. */
  const [brGridSize, setBrGridSize] = useState(100);
  const [placingBrCenter, setPlacingBrCenter] = useState(false);
  // Ruée (D87) : secteurs, zone de départ, ligne de front.
  const rushOn = game.modes.includes('rush');
  const rush = useRush({ socket: null, gameId: game.id, as: 'orga' });
  const rushColors = useMemo(
    () => ({ attackers: colors.get(game.rushRules.attackerTeamId ?? '') ?? '#4DA3FF', defenders: teams.find((tm) => tm.id !== game.rushRules.attackerTeamId)?.color ?? '#FF4D4D' }),
    [colors, teams, game.rushRules.attackerTeamId],
  );
  useEffect(() => {
    void zones.refresh();
  }, [zones.refresh]);
  // Battle Royale (D99) : avant le départ, aperçu de la zone de départ (sans le cercle suivant, tiré au hasard).
  const brOn = game.modes.includes('br');
  const br = useBr({ socket: null, gameId: game.id, as: 'orga' });
  const brShown = useMemo(() => (brOn && br.state ? (br.state.seed === null ? { ...br.state, enabled: true, seed: 0, playedMs: 0, running: false } : br.state) : null), [brOn, br.state]);
  useBrLayer(map, brShown, undefined, br.state?.seed === null);
  const saveBr = (brRules: BrRules) =>
    run(async () => {
      onSaved(await api<Game>(`/games/${game.id}`, { method: 'PATCH', body: { brRules } }));
      await br.refresh();
    });
  const memberNames = useMemo(() => new Map((members.data ?? []).map((m) => [m.membershipId, m.callsign || m.nickname])), [members.data]);
  useEffect(() => {
    if (!map || !placingBrCenter) return;
    map.getCanvas().style.cursor = 'crosshair';
    const click = (e: MapMouseEvent) => {
      setPlacingBrCenter(false);
      void saveBr({ ...game.brRules, center: [e.lngLat.lng, e.lngLat.lat] });
    };
    map.once('click', click);
    return () => {
      map.off('click', click);
      map.getCanvas().style.cursor = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, placingBrCenter]);
  useZonesLayer(map, escortOn || rushOn || brOn || (enabled && game.flagRules.frontLine) ? zones.zones : []);
  useEscortLayer(map, escortOn ? escort.state : null, zones.zones);
  useRushLayer(map, rushOn ? rush.state : null, zones.zones, rushColors);
  const saveRush = (rushRules: RushRules) =>
    run(async () => {
      onSaved(await api<Game>(`/games/${game.id}`, { method: 'PATCH', body: { rushRules } }));
      await rush.refresh();
    });
  const saveEscort = (escortRules: EscortRules) =>
    run(async () => {
      onSaved(await api<Game>(`/games/${game.id}`, { method: 'PATCH', body: { escortRules } }));
      await escort.refresh();
    });

  // Pas de temps réel dans cet onglet : le score se relit pendant la partie (D76).
  const scoringLive = ((enabled && game.flagRules.scoring.enabled) || escortOn || rushOn || brOn) && game.status === 'running';
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!scoringLive) return;
    const id = window.setInterval(() => {
      setNow(Date.now());
      void flags.refresh();
      if (escortOn) void escort.refresh();
      if (rushOn) void rush.refresh();
      if (brOn) void br.refresh();
    }, 5_000);
    return () => window.clearInterval(id);
  }, [scoringLive, flags.refresh, escortOn, escort.refresh, rushOn, rush.refresh, brOn, br.refresh]);

  // Placement : le prochain clic sur la carte pose (ou déplace) le drapeau.
  useEffect(() => {
    if (!map || !placing) return;
    map.getCanvas().style.cursor = 'crosshair';
    const click = (e: MapMouseEvent) => {
      const position: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      setPlacing(null);
      void run(async () => {
        if (placing.kind === 'move') await flags.update(placing.id, { position });
        else setSelected((await flags.create({ name: nextName(flags.flags.map((f) => f.name), (n) => t('flags.defaultName', { n })), position })).id);
      });
    };
    map.once('click', click);
    return () => {
      map.off('click', click);
      map.getCanvas().style.cursor = '';
    };
  }, [map, placing, flags, run]);

  const pickTab = (m: GameMode) => {
    sessionStorage.setItem(`bse.modeTab.${game.id}`, m);
    setPlacing(null);
    setPlacingBrCenter(false);
    setModeTab(m);
  };
  const toggleMode = (m: GameMode, on: boolean) => {
    pickTab(m);
    void run(async () => {
      onSaved(await api<Game>(`/games/${game.id}`, { method: 'PATCH', body: { modes: on ? [...new Set([...game.modes, m])] : game.modes.filter((x) => x !== m) } }));
      if (m === 'escort') await escort.refresh();
      if (m === 'rush') await rush.refresh();
      if (m === 'br') await br.refresh();
    });
  };
  /** Ce qui manque à un mode activé pour se jouer ; null = prêt. */
  const missing = (m: GameMode): string | null => {
    if (m === 'flags') {
      const noQr = flags.flags.filter((f) => !f.tagId).length;
      return flags.flags.length === 0 ? t('flags.card.noFlag') : noQr ? t('flags.card.noQr', { count: noQr }) : null;
    }
    if (m === 'escort') return escort.state?.enabled === false ? t('flags.card.escort') : null;
    if (m === 'rush') return rush.state?.enabled === false ? t('flags.card.rush') : null;
    return game.brRules.shape === 'grid' && !game.brRules.gridZoneId ? t('flags.card.br') : null;
  };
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

  const saveFlagRules = (flagRules: FlagRules) => void run(async () => onSaved(await api<Game>(`/games/${game.id}`, { method: 'PATCH', body: { flagRules } })));
  const tagList = tags.data ?? [];
  const usedBy = new Map(flags.flags.filter((f) => f.tagId).map((f) => [f.tagId!, f]));

  return (
    <div className="stack modes">
      <div className="mode-cards" role="group" aria-label={t('flags.modesTitle')}>
        {GAME_MODES.map((m) => {
          const on = game.modes.includes(m);
          return (
            <div key={m} className="panel mode-card" data-current={modeTab === m || undefined}>
              <button className="mode-card-name" aria-pressed={modeTab === m} onClick={() => pickTab(m)}>
                <Icon name={MODE_ICONS[m]} /> {t(`flags.modeTab.${m}`)}
              </button>
              <input type="checkbox" className="switch" checked={on} disabled={readOnly} aria-label={t('flags.modeSwitch', { mode: t(`flags.modeTab.${m}`) })} onChange={(e) => toggleMode(m, e.target.checked)} />
              <p className="hint">{t(`flags.card.about.${m}`)}</p>
              <span className="mode-state" data-state={!on ? 'off' : missing(m) ? 'todo' : 'ok'}>{!on ? t('flags.card.off') : (missing(m) ?? t('flags.card.ready'))}</span>
            </div>
          );
        })}
      </div>

      <div className="mode-map panel">
        {map && drawingZone && (
          <ZoneDrawer
            map={map}
            shape={drawingZone}
            onCancel={() => setDrawingZone(null)}
            onDone={({ geometry, radius }) => {
              const shape = drawingZone;
              setDrawingZone(null);
              void run(async () => {
                if (drawFor === 'br') {
                  // Quadrillage du Battle Royale : une zone « quadrillage » (D58), choisie aussitôt.
                  const g = await zones.create({
                    name: t('br.gridName'),
                    shape,
                    type: 'grid',
                    geometry,
                    style: { color: ZONE_TYPE_COLORS.grid, fillOpacity: 0, width: 1, dashed: false, pattern: 'none', fillPattern: 'solid', iconKey: null, radius: null, gridSize: brGridSize },
                  });
                  await saveBr({ ...game.brRules, gridZoneId: g.id });
                  return;
                }
                const z = await zones.create({
                  name: t(drawFor === 'rush' ? 'rush.zoneName' : 'escort.zoneName', { n: drawFor === 'rush' ? game.rushRules.sectors.length + 1 : zones.zones.length + 1 }),
                  shape,
                  type: 'objective',
                  geometry,
                  style: { color: ZONE_TYPE_COLORS.objective, fillOpacity: 0.15, width: 2, dashed: false, pattern: 'none', fillPattern: 'solid', iconKey: null, radius, gridSize: null },
                });
                if (drawFor === 'rush') await saveRush({ ...game.rushRules, sectors: [...game.rushRules.sectors, { zoneId: z.id, withPrevious: false }] });
                else await saveEscort({ ...game.escortRules, steps: [...game.escortRules.steps, { zoneId: z.id, holdSec: 0, alertEnemies: true, alertDone: false }] });
              });
            }}
          />
        )}
        <TacticalMap basemap={basemap} bounds={game.bounds} fitToBounds onReady={setMap} />
        {placingBrCenter && <div className="map-toast" role="status">{t('br.placeCenterHint')}</div>}
        {placing && <div className="map-toast" role="status">{t(placing.kind === 'new' ? 'flags.placeHint' : 'flags.moveHint')}</div>}
      </div>

      {!game.modes.includes(modeTab) && <p className="panel hint">{t(modeTab === 'flags' ? 'flags.card.prepare' : 'flags.card.turnOn')}</p>}

      {modeTab === 'flags' && (
        <div className="mode-cols">
          <div className="stack">
            <ModePanel
              icon="flag"
              title={`${t('flags.title')} (${flags.flags.length})`}
              action={
                <button className="btn btn-primary" disabled={frozen} aria-pressed={placing?.kind === 'new'} onClick={() => setPlacing(placing ? null : { kind: 'new' })}>
                  + {t('flags.place')}
                </button>
              }
            >
              {flags.flags.length === 0 && <p className="hint">{t('flags.empty')}</p>}
              <ul className="rows stack">
                {flags.flags.map((f) => (
                  <li key={f.id} id={`flag-${f.id}`} className="flag-row" data-selected={selected === f.id}>
                    <button className="flag-line" aria-expanded={selected === f.id} onClick={() => setSelected(selected === f.id ? null : f.id)}>
                      <span style={{ color: f.ownerTeamId ? colors.get(f.ownerTeamId) : undefined }}><Icon name="flag" /></span>
                      <strong>{f.name}</strong>
                      {f.orgaLocked && <Icon name="lock" />}
                      <span className="mode-state" data-state={f.tagId ? 'ok' : 'todo'}>{t(f.tagId ? 'flags.qrOk' : 'flags.noQrOption')}</span>
                      <CaptureOrder flag={f} flags={flags.flags} teams={teams} />
                    </button>
                    {selected === f.id && (
                      <div className="stack">
                        <div className="field-row">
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
                          <button
                            className="btn btn-danger"
                            disabled={frozen}
                            onClick={() => confirm(t('flags.deleteConfirm', { name: f.name })) && void run(() => flags.remove(f.id))}
                            aria-label={t('common.delete')}
                          >
                            <Icon name="trash" />
                          </button>
                        </div>
                        <Choice
                          label={t('flags.owner')}
                          value={f.ownerTeamId ?? ''}
                          disabled={frozen}
                          options={[{ value: '', text: t('flags.neutral') }, ...teams.map((tm) => ({ value: tm.id, text: tm.name, color: tm.color }))]}
                          onChange={(id) => void patch(f.id, { ownerTeamId: id || null })}
                        />
                        {flags.flags.length > 1 && (
                          <div className="stack">
                            <span className="field-title">{t('flags.conditions')}</span>
                            <FlagConditions flag={f} flags={flags.flags} teams={teams} colors={colors} frozen={frozen} onChange={(prerequisites) => void patch(f.id, { prerequisites })} />
                          </div>
                        )}
                        {game.flagRules.scoring.enabled && game.flagRules.scoring.useFlagValues && (
                          <label className="rule">
                            {t('flags.scoring.value')}
                            <input
                              key={f.value}
                              type="number"
                              min={1}
                              max={100}
                              defaultValue={f.value}
                              disabled={frozen}
                              onBlur={(e) => {
                                const v = Math.min(100, Math.max(1, Math.round(Number(e.target.value) || 1)));
                                if (v !== f.value) void patch(f.id, { value: v });
                                else e.target.value = String(v);
                              }}
                            />
                          </label>
                        )}
                        <label className="rule">
                          <span><Icon name="qr" /> {t('flags.qr')}</span>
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
                        <label className="rule-switch">
                          <input type="checkbox" className="switch" checked={f.orgaLocked} disabled={frozen} onChange={(e) => void patch(f.id, { orgaLocked: e.target.checked })} /> {t('flags.lock')}
                        </label>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </ModePanel>
          </div>
          <div className="stack">
            {enabled && <FlagRulesEditor rules={game.flagRules} zones={zones.zones} disabled={readOnly} onChange={saveFlagRules} />}
            <ModePanel icon="qr" title={`${t('flags.qrTitle')} (${tagList.length})`} action={tagList.length > 0 && <button className="btn" onClick={print}>{t('flags.printQr')}</button>}>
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
            </ModePanel>
          </div>
          {enabled && (
            <div className="stack">
              <ScoringEditor rules={game.flagRules} disabled={readOnly} onChange={saveFlagRules} />
              {game.flagRules.scoring.enabled && (
                <ModePanel icon="live" title={t('flags.score.title')}>
                  <ScorePanel
                    score={flags.score}
                    rules={game.flagRules.scoring}
                    teams={teams}
                    running={game.status === 'running'}
                    now={now}
                    readOnly={readOnly || game.status === 'archived'}
                    onAdjust={(teamId, delta, reason) => run(() => flags.adjustScore({ teamId, delta, reason }))}
                    onReset={() => run(() => flags.resetScore())}
                  />
                </ModePanel>
              )}
            </div>
          )}
        </div>
      )}

      {modeTab === 'escort' && escortOn && (
        <EscortEditor
          rules={game.escortRules}
          members={members.data ?? []}
          teams={teams}
          zones={zones.zones}
          disabled={readOnly || game.status === 'ended'}
          drawing={drawingZone !== null}
          onChange={(r) => void saveEscort(r)}
          onDraw={(shape) => {
            setPlacing(null);
            setDrawFor('escort');
            setDrawingZone(shape);
          }}
        >
          <ModePanel icon="live" title={t('escort.progress')}>
            <EscortStatus
              state={escort.state}
              zones={zones.zones}
              teams={teams}
              running={game.status === 'running'}
              now={now}
              readOnly={readOnly || game.status === 'archived'}
              onReset={() => void run(() => escort.reset())}
            />
          </ModePanel>
        </EscortEditor>
      )}

      {modeTab === 'rush' && rushOn && (
        <RushEditor
          rules={game.rushRules}
          teams={teams}
          zones={zones.zones}
          disabled={readOnly || game.status === 'ended'}
          drawing={drawingZone !== null}
          onChange={(r) => void saveRush(r)}
          onDraw={(shape) => {
            setPlacing(null);
            setDrawFor('rush');
            setDrawingZone(shape);
          }}
        >
          <ModePanel icon="live" title={t('escort.progress')}>
            <RushStatus state={rush.state} zones={zones.zones} teams={teams} readOnly={readOnly || game.status === 'archived'} onReset={() => void run(() => rush.reset())} onAssign={(z, side) => void run(() => rush.assign(z, side))} />
          </ModePanel>
        </RushEditor>
      )}

      {modeTab === 'br' && brOn && (
        <BrEditor
          rules={game.brRules}
          zones={zones.zones}
          disabled={readOnly || game.status === 'ended'}
          placingCenter={placingBrCenter}
          onChange={(r) => void saveBr(r)}
          onPlaceCenter={() => {
            setPlacing(null);
            setPlacingBrCenter((v) => !v);
          }}
          onDrawGrid={(size) => {
            setPlacing(null);
            setBrGridSize(size);
            setDrawFor('br');
            setDrawingZone('rectangle');
          }}
        >
          <ModePanel icon="live" title={t('escort.progress')}>
            <BrStatus
              state={br.state}
              names={memberNames}
              teams={teams}
              readOnly={readOnly || game.status === 'archived'}
              onEliminate={(id) => void run(() => br.eliminate(id))}
              onRevive={(id) => void run(() => br.revive(id))}
              onReset={() => void run(() => br.reset())}
            />
          </ModePanel>
        </BrEditor>
      )}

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
