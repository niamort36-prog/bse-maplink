import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FLAG_PERKS, prerequisitesMet, type Flag, type PerkActivation, type PerkGrant } from '@bse/shared';
import { mmss } from '../perks/PerkBar';
import { Icon, perkIcon } from '../ui/Icon';
import { CaptureScanner } from './CaptureScanner';
import { capturableBy, flagColor } from './model';

/**
 * Fenêtre d'un drapeau côté joueur (D71) : à qui il est, ce qui le bloque,
 * « Capturer » (scan du QR sur place), et sur nos drapeaux les perks verrou et
 * alarme. Le serveur tranche tout ; cette fenêtre ne fait que proposer.
 */
export function FlagPanel({
  flag,
  flags,
  teamId,
  canPlay,
  grants,
  activations,
  level,
  now,
  onCapture,
  onLaunch,
  onClose,
}: {
  flag: Flag;
  flags: readonly Flag[];
  teamId: string | null;
  canPlay: boolean;
  grants: readonly PerkGrant[];
  activations: readonly PerkActivation[];
  level: number;
  now: number;
  onCapture: (code: string) => Promise<void>;
  onLaunch: (perkId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const mine = flag.ownerTeamId !== null && flag.ownerTeamId === teamId;
  const lock = activations.find((a) => a.flagId === flag.id && a.perkId === 'flagLock' && !a.neutralizedAt && Date.parse(a.endsAt) > now);
  const alarm = activations.find((a) => a.flagId === flag.id && a.perkId === 'flagAlarm' && a.teamId === teamId && !a.neutralizedAt && Date.parse(a.endsAt) > now);
  const names = new Map(flags.map((f) => [f.id, f.name]));
  const needed = flag.prerequisites.flagIds.filter((id) => names.has(id));
  const open = capturableBy(flag, teamId, flags) && !lock;
  const owner = flag.ownerTeamId === null ? t('flags.neutral') : mine ? t('flags.ours') : t('flags.theirs');

  const capture = async (code: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await onCapture(code);
    } catch {
      // Le message d'erreur est déjà affiché par l'écran carte ; on peut rescanner.
    } finally {
      // Le scanner s'arrête au premier QR lu : on revient au bouton dans tous les cas.
      setScanning(false);
      setBusy(false);
    }
  };

  return (
    <div className="player-panel stack" role="dialog" aria-label={flag.name}>
      <div className="topbar">
        <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ color: flagColor(flag.ownerTeamId, { teamId }) }}><Icon name="flag" /></span> {flag.name}
        </h2>
        <button className="btn" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      <p style={{ margin: 0 }}>{owner}</p>
      {flag.orgaLocked && <p className="hint"><Icon name="lock" /> {t('flags.orgaLocked')}</p>}
      {lock && <p className="hint"><Icon name="lock" /> {t('flags.perkLocked', { t: mmss(Date.parse(lock.endsAt) - now) })}</p>}
      {alarm && <p className="hint"><Icon name="alarm" /> {t('flags.alarmOn', { t: mmss(Date.parse(alarm.endsAt) - now) })}</p>}
      {needed.length > 0 && (
        <p className="hint">
          {t(
            teamId && prerequisitesMet(flag, teamId, (id) => flags.find((f) => f.id === id)?.ownerTeamId)
              ? 'flags.unlocked'
              : flag.prerequisites.mode === 'any'
                ? 'flags.needAny'
                : 'flags.needAll',
            { names: needed.map((id) => names.get(id)).join(', ') },
          )}
        </p>
      )}
      {scanning ? (
        <CaptureScanner busy={busy} onCode={(code) => void capture(code)} onCancel={() => setScanning(false)} />
      ) : (
        !mine && (
          <button className="btn btn-primary" disabled={!canPlay || !open || !flag.hasQr} onClick={() => setScanning(true)}>
            <Icon name="qr" /> {t('flags.capture')}
          </button>
        )
      )}
      {!mine && !open && canPlay && !flag.orgaLocked && !lock && needed.length > 0 && <p className="hint">{t('flags.notYet')}</p>}
      {!flag.hasQr && !mine && <p className="hint">{t('flags.noQr')}</p>}
      {mine &&
        grants
          .filter((g) => FLAG_PERKS.includes(g.perkId))
          .map((g) => {
            const left = g.uses === null ? null : g.uses - g.used;
            const wait = g.readyAt ? Date.parse(g.readyAt) - now : 0;
            const disabled = !canPlay || !g.allowedLevels.includes(level) || left === 0 || wait > 0 || (g.perkId === 'flagLock' ? !!lock : !!alarm);
            return (
              <button key={g.perkId} className="btn" disabled={disabled} onClick={() => onLaunch(g.perkId)}>
                <Icon name={perkIcon(g.perkId)} /> {t(`perks.ids.${g.perkId}`)}
                {wait > 0 ? ` ${mmss(wait)}` : left !== null ? ` (${left})` : ''}
              </button>
            );
          })}
    </div>
  );
}
