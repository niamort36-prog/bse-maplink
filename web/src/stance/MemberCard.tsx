import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { canManageUnit, canPlaceMember, INDIVIDUAL_ROLES, leaderLevelFor, type LiveMember, type LiveUnit, type OrbatActor, type PlayerProfile, type Rank } from '@bse/shared';
import { api } from '../api/client';
import { bearing, distance, formatBearing, formatDistance, type LonLat } from '../objects/geometry';
import { useSettings } from '../state/settings';
import { useAsync } from '../ui/useAsync';
import { errorMessage } from '../ui/errors';

/** Détails d'un joueur touché sur la carte (D121) ; son chef y change fonction, unité et chef. Le serveur tranche. */
export function MemberCard({
  gameId, member, units, actor, self, readOnly, myPosition, onProfile, onClose,
}: {
  gameId: string;
  member: LiveMember;
  units: LiveUnit[];
  actor: OrbatActor;
  self: boolean;
  readOnly: boolean;
  myPosition: LonLat | null;
  onProfile: (p: PlayerProfile) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { distanceUnit, angleUnit } = useSettings();
  const ranks = useAsync(() => api<Rank[]>(`/games/${gameId}/ranks`, { as: 'player' }), [gameId]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err, t, i18n.language));
    } finally {
      setBusy(false);
    }
  };
  const call = (path: string, method: string, body: unknown) => api(`/games/${gameId}${path}`, { as: 'player', method, body });

  const unit = units.find((u) => u.id === member.unitId);
  const canPlace = (unitId: string | null) => !readOnly && !self && canPlaceMember(actor, units, member, unitId);
  const canRole = !readOnly && (self || canPlace(member.unitId));
  const places = units.filter((u) => u.teamId === member.teamId && (u.id === member.unitId || canPlace(u.id)));
  const canMove = canPlace(member.unitId) && places.length > 1;
  const isLeader = unit?.leaderMembershipId === member.membershipId;
  const canName = !!unit && !isLeader && !readOnly && !self && canManageUnit(actor, units, unit.id) && (actor.level ?? 9) < leaderLevelFor(unit.kind);
  const at: LonLat | null = member.position ? [member.position.lon, member.position.lat] : null;

  return (
    <div className="player-panel" role="dialog" aria-label={t('stance.details')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{member.callsign || member.nickname}</h2>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      <ul className="rows">
        {member.callsign && <li className="row"><span className="dim">{t('join.nickname')}</span><strong>{member.nickname}</strong></li>}
        <li className="row"><span className="dim">{t('stance.rank')}</span><strong>{ranks.data?.find((r) => r.level === member.level)?.label ?? '…'}</strong></li>
        <li className="row">
          <label className="dim" htmlFor="member-role">{t('stance.function')}</label>
          {canRole ? (
            <select
              id="member-role"
              disabled={busy}
              value={member.individualRole}
              onChange={(e) => {
                const body = { individualRole: e.target.value };
                void run(async () => (self ? onProfile(await api<PlayerProfile>('/me', { as: 'player', method: 'PATCH', body })) : call(`/members/${member.membershipId}`, 'PATCH', body)));
              }}
            >
              {INDIVIDUAL_ROLES.map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}
            </select>
          ) : <strong>{t(`roles.${member.individualRole}`)}</strong>}
        </li>
        <li className="row">
          <label className="dim" htmlFor="member-unit">{t('stance.unit')}</label>
          {canMove ? (
            <select id="member-unit" disabled={busy} value={member.unitId ?? ''} onChange={(e) => void run(() => call(`/members/${member.membershipId}/unit`, 'PUT', { unitId: e.target.value || null }))}>
              {(!member.unitId || canPlace(null)) && <option value="">{t('stance.noUnit')}</option>}
              {places.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          ) : <strong>{unit?.name ?? t('stance.noUnit')}</strong>}
        </li>
        <li className="row"><span className="dim">{t('stance.status')}</span><strong>{t(`playerStatus.${member.status}`)}</strong></li>
        {!self && at && myPosition && (
          <li className="row"><span className="dim">{t('stance.distance')}</span><strong className="data">{formatDistance(distance(myPosition, at), distanceUnit)} · {formatBearing(bearing(myPosition, at), angleUnit)}</strong></li>
        )}
      </ul>
      {isLeader && unit && <p className="hint">★ {t('stance.isLeader', { unit: unit.name })}</p>}
      {canName && <button className="btn" disabled={busy} onClick={() => void run(() => call(`/units/${unit.id}`, 'PATCH', { leaderMembershipId: member.membershipId }))}>★ {t('stance.name', { unit: unit.name })}</button>}
      {(canMove || canName) && <p className="hint">{t('stance.reconnect')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
