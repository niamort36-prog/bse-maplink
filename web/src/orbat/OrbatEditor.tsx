import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { canCreateUnit, canManageUnit, canRestructureUnit, LEVEL, leaderLevelFor, UNIT_KINDS, UNIT_SYMBOLS, type OrbatActor, type UnitPatch } from '@bse/shared';
import { buildTree, canDrop, isDraggable, type Dragged, type OrbatMemberView, type OrbatUnitView, type TreeNode } from './tree';
import { unitIconUrl } from './unitIcon';
import { useDrag } from './useDrag';
import { Icon } from '../ui/Icon';

export interface OrbatActions {
  createUnit: (body: { teamId: string; parentId: string | null; name: string; kind: string }) => Promise<unknown>;
  patchUnit: (unitId: string, patch: UnitPatch) => Promise<unknown>;
  deleteUnit: (unitId: string) => Promise<unknown>;
  placeMember: (membershipId: string, unitId: string | null) => Promise<unknown>;
}

interface Props {
  teams: Array<{ id: string; name: string; color: string }>;
  units: OrbatUnitView[];
  members: OrbatMemberView[];
  actor: OrbatActor;
  rankLabel: (level: number) => string;
  actions: OrbatActions;
  readOnly: boolean;
  /** Affiche les erreurs du serveur (déjà traduites). */
  run: (fn: () => Promise<unknown>) => Promise<void>;
}

const COLORS = ['#3B82F6', '#22C55E', '#EAB308', '#F97316', '#EF4444', '#A855F7', '#14B8A6', '#F2F2F2'];

/**
 * Écran ORBAT (§4.9) : arbre Commandant → sections → groupes → joueurs.
 * Glisser la poignée ⠿ d'un joueur ou d'une unité sur une autre unité ;
 * toucher une unité pour la régler (nom, symbole, fréquence, couleur, chef).
 */
export function OrbatEditor({ teams, units, members, actor, rankLabel, actions, readOnly, run }: Props) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<string | null>(null);
  const [placing, setPlacing] = useState<string | null>(null);

  const drop = useCallback(
    (d: Dragged, target: string | null) => {
      if (!canDrop(actor, units, members, d, target)) return;
      void run(() => (d.type === 'member' ? actions.placeMember(d.id, target) : actions.patchUnit(d.id, { parentId: target })));
    },
    [actor, units, members, actions, run],
  );
  const { drag, handleProps } = useDrag(drop);
  const dropOk = (target: string | null) => (drag ? canDrop(actor, units, members, drag.item, target) : false);
  const dropClass = (target: string | null) =>
    drag ? (dropOk(target) ? (drag.over === target ? ' drop-over' : ' drop-ok') : ' drop-no') : '';

  const grip = (item: Dragged, label: string, teamId: string) =>
    !readOnly && isDraggable(actor, units, members, item, teamId) ? (
      <span className="orbat-grip" role="button" aria-label={t('orbat.drag', { name: label })} title={t('orbat.drag', { name: label })} {...handleProps(item, label)}>
        ⠿
      </span>
    ) : null;

  const memberRow = (m: OrbatMemberView, unit: OrbatUnitView | null) => (
    <li key={m.membershipId} className="orbat-member">
      {grip({ type: 'member', id: m.membershipId }, m.name, m.teamId ?? '')}
      <button
        className="link-button"
        disabled={readOnly || !isDraggable(actor, units, members, { type: 'member', id: m.membershipId }, m.teamId ?? '')}
        onClick={() => setPlacing(placing === m.membershipId ? null : m.membershipId)}
      >
        {unit?.leaderMembershipId === m.membershipId && <span title={t('orbat.leader')}>★ </span>}
        <strong>{m.name}</strong> <span className="dim">· {rankLabel(m.level)} · {t(`roles.${m.individualRole}`)}</span>
      </button>
      {placing === m.membershipId && (
        <select
          aria-label={t('orbat.placeIn')}
          autoFocus
          value=""
          onChange={(e) => {
            const target = e.target.value === '-' ? null : e.target.value;
            setPlacing(null);
            void run(() => actions.placeMember(m.membershipId, target));
          }}
        >
          <option value="" disabled>{t('orbat.placeIn')}</option>
          {canDrop(actor, units, members, { type: 'member', id: m.membershipId }, null) && <option value="-">{t('orbat.noUnit')}</option>}
          {units
            .filter((u) => u.teamId === m.teamId && canDrop(actor, units, members, { type: 'member', id: m.membershipId }, u.id))
            .map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      )}
    </li>
  );

  const unitCard = (n: TreeNode) => {
    const u = n.unit;
    const manage = !readOnly && canManageUnit(actor, units, u.id);
    return (
      <li key={u.id} className={`orbat-unit${dropClass(u.id)}`} data-drop={u.id} style={u.color ? { borderLeftColor: u.color } : undefined}>
        <div className="orbat-unit-head">
          {grip({ type: 'unit', id: u.id }, u.name, u.teamId)}
          <img src={unitIconUrl(u.symbol, u.kind, u.color)} alt="" />
          <button className="link-button orbat-unit-name" disabled={!manage} onClick={() => setEditing(editing === u.id ? null : u.id)}>
            <strong>{u.name}</strong> <span className="dim">{t(`console.kinds.${u.kind}`)}</span>
            {u.radioFrequency && <span className="data"> · <Icon name="radio" /> {u.radioFrequency}</span>}
          </button>
          {manage && <span className="dim" aria-hidden>✎</span>}
        </div>
        {editing === u.id && <UnitForm unit={u} node={n} actor={actor} units={units} actions={actions} run={run} onDone={() => setEditing(null)} />}
        <ul className="orbat-members">{n.members.map((m) => memberRow(m, u))}</ul>
        {n.children.length > 0 && <ul className="orbat-children">{n.children.map(unitCard)}</ul>}
        {!readOnly && canCreateUnit(actor, units, u.teamId, u.id) && u.kind !== 'team' && (
          <NewUnit teamId={u.teamId} parentId={u.id} defaultKind={u.kind === 'section' ? 'squad' : 'team'} actions={actions} run={run} />
        )}
      </li>
    );
  };

  const visibleTeams = actor.kind === 'orga' ? teams : teams.filter((x) => x.id === actor.teamId);
  const anyEditable =
    !readOnly &&
    (units.some((u) => canManageUnit(actor, units, u.id)) || visibleTeams.some((x) => canCreateUnit(actor, units, x.id, null)));

  return (
    <div className={`orbat${drag ? ' dragging' : ''}`}>
      {visibleTeams.map((team) => {
        const { roots, loose } = buildTree(units, members, team.id);
        return (
          <section key={team.id} className="orbat-team">
            <h3 className={`orbat-team-head${dropClass(null)}`} data-drop="">
              <span className="swatch" style={{ background: team.color }} /> {team.name}
            </h3>
            {loose.length > 0 && (
              <div className={`orbat-loose${dropClass(null)}`} data-drop="">
                <div className="field-label">{t('orbat.command')}</div>
                <ul className="orbat-members">{loose.map((m) => memberRow(m, null))}</ul>
              </div>
            )}
            <ul className="orbat-children">{roots.map(unitCard)}</ul>
            {roots.length === 0 && <p className="dim">{t('console.noUnits')}</p>}
            {!readOnly && canCreateUnit(actor, units, team.id, null) && (
              <NewUnit teamId={team.id} parentId={null} defaultKind="squad" actions={actions} run={run} />
            )}
          </section>
        );
      })}
      {drag && (
        <div className="orbat-ghost" style={{ left: drag.x, top: drag.y }} aria-hidden>
          {drag.label}
        </div>
      )}
      {anyEditable && <p className="hint">{t('orbat.hint')}</p>}
    </div>
  );
}

function NewUnit({ teamId, parentId, defaultKind, actions, run }: { teamId: string; parentId: string | null; defaultKind: string; actions: OrbatActions; run: Props['run'] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState(defaultKind);
  if (!open) return <button className="btn orbat-add" onClick={() => setOpen(true)}>+ {parentId ? t('orbat.addSubunit') : t('console.addUnit')}</button>;
  return (
    <form
      className="orbat-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        void run(async () => {
          await actions.createUnit({ teamId, parentId, name: name.trim(), kind });
          setName('');
          setOpen(false);
        });
      }}
    >
      <input autoFocus value={name} maxLength={60} placeholder={t('console.unitName')} aria-label={t('console.unitName')} onChange={(e) => setName(e.target.value)} />
      <select value={kind} aria-label={t('console.unitKind')} onChange={(e) => setKind(e.target.value)}>
        {UNIT_KINDS.map((k) => <option key={k} value={k}>{t(`console.kinds.${k}`)}</option>)}
      </select>
      <button className="btn btn-primary" type="submit">{t('orbat.create')}</button>
      <button className="btn" type="button" onClick={() => setOpen(false)}>{t('common.cancel')}</button>
    </form>
  );
}

function UnitForm(props: { unit: OrbatUnitView; node: TreeNode; actor: OrbatActor; units: OrbatUnitView[]; actions: OrbatActions; run: Props['run']; onDone: () => void }) {
  const { unit, node, actor, units, actions, run, onDone } = props;
  const { t } = useTranslation();
  const [name, setName] = useState(unit.name);
  const [kind, setKind] = useState(unit.kind);
  const [freq, setFreq] = useState(unit.radioFrequency ?? '');
  const [symbol, setSymbol] = useState(unit.symbol);
  const [color, setColor] = useState<string | null>(unit.color);
  const [leader, setLeader] = useState(unit.leaderMembershipId ?? '');
  // Nommer un chef donne le grade de la fonction : il faut être au-dessus.
  const canNameLeader = actor.kind === 'orga' || (actor.level ?? LEVEL.player) < leaderLevelFor(kind);
  const restructure = canRestructureUnit(actor, units, unit.id);
  const symbols = useMemo(() => UNIT_SYMBOLS, []);

  const save = () =>
    run(async () => {
      const patch: UnitPatch = {};
      if (name.trim() !== unit.name) patch.name = name.trim();
      if (kind !== unit.kind) patch.kind = kind as UnitPatch['kind'];
      if ((freq.trim() || null) !== unit.radioFrequency) patch.radioFrequency = freq.trim() || null;
      if (symbol !== unit.symbol) patch.symbol = symbol as UnitPatch['symbol'];
      if (color !== unit.color) patch.color = color;
      if (canNameLeader && (leader || null) !== unit.leaderMembershipId) patch.leaderMembershipId = leader || null;
      if (Object.keys(patch).length > 0) await actions.patchUnit(unit.id, patch);
      onDone();
    });

  return (
    <form
      className="orbat-form orbat-unit-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="field-grid">
        <label className="field">
          <span className="field-label">{t('console.unitName')}</span>
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">{t('console.unitKind')}</span>
          <select value={kind} disabled={!restructure} onChange={(e) => setKind(e.target.value)}>
            {UNIT_KINDS.map((k) => <option key={k} value={k}>{t(`console.kinds.${k}`)}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">{t('console.radio')}</span>
          <input className="data" value={freq} maxLength={20} placeholder="446.006" onChange={(e) => setFreq(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">{t('orbat.leader')}</span>
          <select value={leader} disabled={!canNameLeader} onChange={(e) => setLeader(e.target.value)}>
            <option value="">{t('orbat.noLeader')}</option>
            {node.members.map((m) => <option key={m.membershipId} value={m.membershipId}>{m.name}</option>)}
          </select>
        </label>
      </div>
      <span className="field-label">{t('orbat.symbol')}</span>
      <div className="choice-row">
        {symbols.map((s) => (
          <button key={s} type="button" role="radio" aria-checked={symbol === s} className="btn choice orbat-symbol" title={t(`orbat.symbols.${s}`)} onClick={() => setSymbol(s)}>
            <img src={unitIconUrl(s, kind, color)} alt="" />
            <span>{t(`orbat.symbols.${s}`)}</span>
          </button>
        ))}
      </div>
      <span className="field-label">{t('orbat.color')}</span>
      <div className="choice-row">
        <button type="button" role="radio" aria-checked={color === null} className="btn choice" onClick={() => setColor(null)}>{t('orbat.noColor')}</button>
        {COLORS.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={c} className="color-dot" style={{ background: c }} onClick={() => setColor(c)} />
        ))}
      </div>
      <div className="row-actions" style={{ marginTop: 8 }}>
        <button className="btn btn-primary" type="submit">{t('common.save')}</button>
        <button className="btn" type="button" onClick={onDone}>{t('common.cancel')}</button>
        {restructure && (
          <button
            className="btn"
            type="button"
            onClick={() => {
              if (!confirm(t('orbat.deleteConfirm', { name: unit.name }))) return;
              void run(async () => {
                await actions.deleteUnit(unit.id);
                onDone();
              });
            }}
          >
            {t('console.delete')}
          </button>
        )}
      </div>
    </form>
  );
}
