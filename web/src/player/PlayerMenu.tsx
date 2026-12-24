import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { INDIVIDUAL_ROLES, LEVEL, type PlayerProfile, type Rank, type Team, type Unit } from '@bse/shared';
import { api } from '../api/client';
import { logout } from '../games/sessions';
import { usePlayerSession } from '../state/playerSession';
import { InvitePanel } from '../invites/InvitePanel';
import { useAsync } from '../ui/useAsync';
import { errorMessage } from '../ui/errors';
import { Icon } from '../ui/Icon';

/** Panneau du joueur : profil, invitations de grade inférieur (§4.9), quitter. */
export function PlayerMenu({
  profile,
  onClose,
  onOpenOrbat,
  onOpenDrones,
  droneCount = 0,
  onOpenMesh,
  meshOn = false,
  startInviting = false,
  onOpenSandbox,
  onReturn,
}: {
  profile: PlayerProfile;
  onClose: () => void;
  onOpenOrbat: () => void;
  /** Drones de l'équipe (D65) : position et vidéo. */
  onOpenDrones?: () => void;
  droneCount?: number;
  /** Module Meshtastic (D73) : relais radio hors réseau. */
  onOpenMesh?: () => void;
  meshOn?: boolean;
  startInviting?: boolean;
  /** Partie ouverte, en cours ou en pause (D126) : ses sandbox. */
  onOpenSandbox?: () => void;
  /** Sandbox ouvert depuis une partie : y revenir. */
  onReturn?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const leave = usePlayerSession((s) => s.leave);
  const setProfile = usePlayerSession((s) => s.setProfile);
  const [roleError, setRoleError] = useState<string | null>(null);

  const changeRole = async (individualRole: PlayerProfile['individualRole']) => {
    setRoleError(null);
    try {
      setProfile(await api<PlayerProfile>('/me', { as: 'player', method: 'PATCH', body: { individualRole } }));
    } catch (err) {
      setRoleError(errorMessage(err, t, i18n.language));
    }
  };
  /** « Quitter » : aller à l'accueil en restant dans la partie, ou en sortir pour de bon (D128). */
  const [quitting, setQuitting] = useState(false);
  const [inviting, setInviting] = useState(startInviting);
  // Dans le sandbox d'une partie, on invite depuis l'ORBAT (SandboxPanel).
  const linked = !!profile.game.parentId;
  const canInvite = !linked && profile.level < LEVEL.player && profile.team !== null;
  const gameId = profile.game.id;
  const units = useAsync(() => (canInvite ? api<Unit[]>(`/games/${gameId}/units`, { as: 'player' }) : Promise.resolve([])), [gameId, canInvite]);
  const ranks = useAsync(() => api<Rank[]>(`/games/${gameId}/ranks`, { as: 'player' }), [gameId]);

  // Sortie rapide (D59) : seul son créateur (commandant) la termine ; tout est effacé quelques minutes après.
  const sandbox = !!profile.game.sandbox;
  const quickHost = profile.game.quick && profile.level === LEVEL.commander && profile.game.status !== 'ended';
  const endQuick = async () => {
    if (!confirm(t(sandbox ? 'sandbox.endConfirm' : 'quick.endConfirm'))) return;
    try {
      await api('/me/quick-game/end', { as: 'player', method: 'POST' });
      onClose();
    } catch (err) {
      setRoleError(errorMessage(err, t, i18n.language));
    }
  };

  const quit = async () => {
    await logout(profile, usePlayerSession.getState().token);
    leave();
    navigate('/', { replace: true });
  };

  const team: Team | null = profile.team ? { id: profile.team.id, gameId, name: profile.team.name, color: '', defaultSidc: null } : null;

  // Inviter remplace le profil dans la même fenêtre (sinon deux écrans à faire défiler sur téléphone).
  if (inviting && canInvite) {
    return (
      <div className="player-panel" role="dialog" aria-label={t('player.invite')}>
        <div className="topbar" style={{ marginBottom: '0.5rem' }}>
          <button className="btn" onClick={() => setInviting(false)}>← {t('common.back')}</button>
          <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
        </div>
        {team && units.data && ranks.data ? (
          <InvitePanel
            gameId={gameId}
            as="player"
            viewerLevel={sandbox ? LEVEL.squadLeader : profile.level}
            viewerUnitId={profile.level > LEVEL.commander ? (profile.unit?.id ?? null) : null}
            teams={[team]}
            units={units.data}
            ranks={ranks.data}
          />
        ) : (
          <p className="dim">{t('common.loading')}</p>
        )}
      </div>
    );
  }

  if (quitting) {
    const leaveLabel = t(sandbox ? 'sandbox.leave' : 'join.leave');
    return (
      <div className="player-panel stack" role="dialog" aria-label={leaveLabel}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{leaveLabel}</h2>
        <button className="btn btn-primary btn-block" onClick={() => navigate('/')}><Icon name="home" /> {t('games.goHome')}</button>
        <p className="hint" style={{ margin: 0 }}>{t(sandbox ? 'games.goHomeSandboxHint' : 'games.goHomeHint')}</p>
        <button className="btn btn-danger btn-block" onClick={() => void quit()}>{leaveLabel}</button>
        <p className="hint" style={{ margin: 0 }}>{t(linked ? 'sandbox.leaveLinkedConfirm' : sandbox ? 'sandbox.leaveConfirm' : 'join.leaveConfirm')}</p>
        <button className="btn btn-block" onClick={() => setQuitting(false)}>{t('common.cancel')}</button>
      </div>
    );
  }

  return (
    <div className="player-panel" role="dialog" aria-label={t('player.menu')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{profile.game.name}</h2>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      <ul className="rows">
        <li className="row"><span className="dim">{t('join.nickname')}</span><strong>{profile.nickname}{profile.callsign && <span className="data"> [{profile.callsign}]</span>}</strong></li>
        <li className="row"><span className="dim">{t('join.asRank')}</span><strong>{profile.rankLabel}</strong></li>
        {profile.team && <li className="row"><span className="dim">{t('join.inTeam')}</span><strong>{profile.team.name}</strong></li>}
        {profile.unit && <li className="row"><span className="dim">{t('join.inUnit')}</span><strong>{profile.unit.name}</strong></li>}
        {!linked && <li className="row">
          <label className="dim" htmlFor="my-role">{t('live.symbol')}</label>
          <select id="my-role" value={profile.individualRole} onChange={(e) => void changeRole(e.target.value as PlayerProfile['individualRole'])}>
            {INDIVIDUAL_ROLES.map((r) => (
              <option key={r} value={r}>{t(`roles.${r}`)}</option>
            ))}
          </select>
        </li>}
        {roleError && <li className="error" role="alert">{roleError}</li>}
      </ul>
      {profile.game.quick && (
        <p className="hint">
          {linked ? t('sandbox.linkedLimits') : t(sandbox ? 'sandbox.limits' : 'quick.limits', { date: profile.game.expiresAt ? new Date(profile.game.expiresAt).toLocaleString(i18n.language, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '' })}
        </p>
      )}
      <div className="row-actions" style={{ margin: '1rem 0 0' }}>
        {onReturn && <button className="btn btn-primary" onClick={onReturn}>{t('sandbox.return')}</button>}
        {onOpenSandbox && <button className="btn" onClick={onOpenSandbox}><Icon name="pencil" /> {t('sandbox.title')}</button>}
        {profile.team && !linked && <button className="btn" onClick={onOpenOrbat}>{t('orbat.open')}</button>}
        {profile.team && onOpenDrones && (
          <button className="btn" onClick={onOpenDrones}>
            <Icon name="drone" /> {t('drones.title')}{droneCount > 0 && <span className="data"> ({droneCount})</span>}
          </button>
        )}
        {profile.team && onOpenMesh && (
          <button className="btn" onClick={onOpenMesh}>
            <Icon name="mesh" /> {t('mesh.title')}{meshOn && <span className="data"> · {t('mesh.on')}</span>}
          </button>
        )}
        {canInvite && <button className="btn btn-primary" onClick={() => setInviting(true)}>{t('player.invite')}</button>}
        <button className="btn" onClick={() => setQuitting(true)}>{t(sandbox ? 'sandbox.leave' : 'join.leave')}</button>
        {quickHost && <button className="btn btn-danger" onClick={() => void endQuick()}>{t(sandbox ? 'sandbox.end' : 'quick.end')}</button>}
      </div>
    </div>
  );
}
