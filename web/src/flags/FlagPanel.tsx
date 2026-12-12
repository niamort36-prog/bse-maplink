import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { conditionsFor, FLAG_PERKS, prerequisitesMet, type Flag, type FlagRules, type PerkActivation, type PerkGrant } from '@bse/shared';
import { mmss } from '../perks/PerkBar';
import { Icon, perkIcon } from '../ui/Icon';
import { CaptureScanner } from './CaptureScanner';
import { capturableBy, flagColor } from './model';
import { captureRatio, type LiveCapture } from './useFlags';

/** Barre de chargement d'une capture en cours (D72), avec la raison d'une pause. */
export function CaptureProgress({ capture, teamId, now }: { capture: LiveCapture; teamId: string | null; now: number }) {
  const { t } = useTranslation();
  const ratio = captureRatio(capture, now);
  const ours = capture.teamId === teamId;
  const left = Math.max(0, capture.durationMs * (1 - ratio));
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="data" style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>{ours ? (capture.by ? t('flags.capturingBy', { by: capture.by }) : t('flags.capturing')) : t('flags.enemyCapturing')}</span>
        <span>{Math.floor(ratio * 100)} % · {mmss(left)}</span>
      </div>
      <div className="capture-bar" data-paused={capture.paused !== null}>
        <span style={{ width: `${ratio * 100}%`, background: capture.paused ? undefined : flagColor(capture.teamId, { teamId }) }} />
      </div>
      {capture.paused && <p className="hint" style={{ margin: 0 }}>{t(`flags.paused.${capture.paused}`)}</p>}
    </div>
  );
}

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
  rules,
  capture: running,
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
  rules: FlagRules;
  /** Capture en cours sur ce drapeau (délai activé), ou null. */
  capture: LiveCapture | null;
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
  // Le chemin de son équipe (D75) : ses conditions propres, sinon les communes.
  const path = conditionsFor(flag.prerequisites, teamId);
  const needed = path.flagIds.filter((id) => names.has(id));
  const open = capturableBy(flag, teamId, flags) && !lock && !running;
  const allowed = rules.captureLevels.includes(level);
  const delay = rules.captureDelay.enabled ? rules.captureDelay : null;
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
      {lock && <p className="hint"><Icon name="lock" /> {t(mine ? 'flags.perkLocked' : 'flags.lockedFor', { t: mmss(Date.parse(lock.endsAt) - now) })}</p>}
      {running && <CaptureProgress capture={running} teamId={teamId} now={now} />}
      {alarm && <p className="hint"><Icon name="alarm" /> {t('flags.alarmOn', { t: mmss(Date.parse(alarm.endsAt) - now) })}</p>}
      {needed.length > 0 && (
        <p className="hint">
          {t(
            teamId && prerequisitesMet(flag, teamId, (id) => flags.find((f) => f.id === id)?.ownerTeamId)
              ? 'flags.unlocked'
              : path.mode === 'any'
                ? 'flags.needAny'
                : 'flags.needAll',
            { names: needed.map((id) => names.get(id)).join(', ') },
          )}
        </p>
      )}
      {scanning ? (
        <CaptureScanner busy={busy} onCode={(code) => void capture(code)} onCancel={() => setScanning(false)} />
      ) : (
        !mine &&
        !running && (
          <button className="btn btn-primary" disabled={!canPlay || !open || !flag.hasQr || !allowed} onClick={() => setScanning(true)}>
            <Icon name="qr" /> {t('flags.capture')}
          </button>
        )
      )}
      {!mine && !running && !allowed && <p className="hint">{t('flags.levelRefused')}</p>}
      {!mine && !running && allowed && delay && open && <p className="hint">{t('flags.zoneHint', { t: mmss(delay.durationSec * 1000), d: delay.diameter })}</p>}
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
