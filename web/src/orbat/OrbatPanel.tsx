import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LiveSnapshot, PlayerProfile, Rank, UnitPatch } from '@bse/shared';
import { api } from '../api/client';
import { useAsync } from '../ui/useAsync';
import { errorMessage } from '../ui/errors';
import { OrbatEditor, type OrbatActions } from './OrbatEditor';

/**
 * ORBAT sur le téléphone (§4.9) : lecture pour tous, édition selon le grade.
 * Les données viennent de la photo temps réel, tenue à jour par le serveur.
 */
export function OrbatPanel({ profile, snapshot, onClose }: { profile: PlayerProfile; snapshot: LiveSnapshot | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const gameId = profile.game.id;
  const ranks = useAsync(() => api<Rank[]>(`/games/${gameId}/ranks`, { as: 'player' }), [gameId]);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err, t, i18n.language));
    }
  };
  const call = (path: string, method: string, body?: unknown) => api(`/games/${gameId}${path}`, { as: 'player', method, body });
  const actions: OrbatActions = {
    createUnit: (body) => call('/units', 'POST', body),
    patchUnit: (unitId, patch: UnitPatch) => call(`/units/${unitId}`, 'PATCH', patch),
    deleteUnit: (unitId) => call(`/units/${unitId}`, 'DELETE'),
    placeMember: (membershipId, unitId) => call(`/members/${membershipId}/unit`, 'PUT', { unitId }),
  };
  const status = snapshot?.gameStatus ?? profile.game.status;

  return (
    <div className="player-panel" role="dialog" aria-label={t('orbat.title')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{t('orbat.title')}</h2>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!snapshot ? (
        <p className="dim">{t('common.loading')}</p>
      ) : (
        <OrbatEditor
          teams={snapshot.teams}
          units={snapshot.units}
          members={snapshot.members.map((m) => ({ ...m, name: m.callsign || m.nickname }))}
          actor={{ kind: 'member', teamId: profile.team?.id ?? null, unitId: profile.unit?.id ?? null, level: profile.level }}
          rankLabel={(level) => ranks.data?.find((r) => r.level === level)?.label ?? ''}
          actions={actions}
          readOnly={status === 'ended' || status === 'archived'}
          run={run}
        />
      )}
    </div>
  );
}
