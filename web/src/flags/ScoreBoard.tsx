import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { leader, type ScoringRules } from '@bse/shared';
import { mmss } from '../perks/PerkBar';
import { flagColor, type FlagViewer } from './model';
import type { LiveScore } from './useFlags';

/** Temps de jeu compté à l'instant local `now` (avance seulement si la partie tourne). */
export function playedAt(score: LiveScore, running: boolean, now: number): number {
  return score.playedMs + (running && score.localAt > 0 && !score.victory ? Math.max(0, now - score.localAt) : 0);
}

/**
 * Score des drapeaux (D76), visible de tous. Côté joueur, son équipe est
 * « Nous » en BLUFOR et les autres « Adversaire » (le joueur ne connaît pas
 * leur nom) ; côté orga, les vraies couleurs et les noms.
 */
export function ScoreLine({
  score,
  rules,
  viewer,
  names,
  running,
  now,
}: {
  score: LiveScore;
  rules: ScoringRules;
  viewer: FlagViewer;
  /** Noms connus des équipes ; absent pour les adversaires d'un joueur. */
  names: ReadonlyMap<string, string>;
  running: boolean;
  now: number;
}) {
  const { t } = useTranslation();
  const others = score.scores.filter((s) => s.teamId !== viewer.teamId);
  const label = (teamId: string) =>
    names.get(teamId) ?? (teamId === viewer.teamId ? t('flags.score.us') : others.length > 1 ? t('flags.score.enemyN', { n: others.findIndex((o) => o.teamId === teamId) + 1 }) : t('flags.score.enemy'));
  // Son équipe d'abord, puis les autres par score.
  const rows = [...score.scores].sort((a, b) => (a.teamId === viewer.teamId ? -1 : b.teamId === viewer.teamId ? 1 : b.points - a.points));
  const left = rules.timeLimitMin !== null ? rules.timeLimitMin * 60_000 - playedAt(score, running, now) : null;
  return (
    <span className="score-line">
      {rows.map((s) => (
        <span key={s.teamId} className="score-team">
          <span className="swatch" style={{ background: flagColor(s.teamId, viewer) }} /> {label(s.teamId)} <strong className="data">{Math.floor(s.points)}</strong>
        </span>
      ))}
      {rules.target !== null && <span className="dim data">/ {rules.target}</span>}
      {left !== null && !score.victory && <span className="dim data">⏱ {mmss(Math.max(0, left))}</span>}
    </span>
  );
}

/** Texte de la victoire, du point de vue de l'équipe qui regarde (ou neutre pour l'orga). */
export function victoryText(t: TFunction, score: LiveScore, viewerTeamId: string | null, names: ReadonlyMap<string, string>): string | null {
  const v = score.victory;
  if (!v) return null;
  const why = t(`flags.score.reasons.${v.reason}`);
  if (v.teamId === null) return `${t('flags.score.draw')} · ${why}`;
  if (viewerTeamId) return `${t(v.teamId === viewerTeamId ? 'flags.score.won' : 'flags.score.lost')} · ${why}`;
  return `${t('flags.score.winner', { team: names.get(v.teamId) ?? '?' })} · ${why}`;
}

/** Score côté orga (onglet « Modes de jeu » et vue live) : tableau, correction avec motif, remise à zéro. */
export function ScorePanel({
  score,
  rules,
  teams,
  running,
  now,
  readOnly,
  onAdjust,
  onReset,
}: {
  score: LiveScore | null;
  rules: ScoringRules;
  teams: ReadonlyArray<{ id: string; name: string; color: string }>;
  running: boolean;
  now: number;
  readOnly: boolean;
  onAdjust: (teamId: string, delta: number, reason: string) => Promise<void>;
  onReset: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [teamId, setTeamId] = useState(teams[0]?.id ?? '');
  const [amount, setAmount] = useState(10);
  const [reason, setReason] = useState('');
  if (!score) return null;
  const names = new Map(teams.map((tm) => [tm.id, tm.name]));
  const viewer: FlagViewer = { teamId: null, colors: new Map(teams.map((tm) => [tm.id, tm.color])) };
  const won = victoryText(t, score, null, names);
  const ahead = leader(score.scores);
  const send = (sign: 1 | -1) => {
    if (!teamId || !reason.trim() || !amount) return;
    void onAdjust(teamId, sign * Math.abs(Math.round(amount)), reason.trim()).then(() => setReason(''));
  };
  return (
    <div className="stack">
      <div className="field-row">
        <ScoreLine score={score} rules={rules} viewer={viewer} names={names} running={running} now={now} />
      </div>
      <p className="hint" style={{ margin: 0 }}>
        {won ?? (ahead ? t('flags.score.ahead', { team: names.get(ahead) ?? '?' }) : t('flags.score.even'))}
        {' · '}
        {t('flags.score.played', { t: mmss(playedAt(score, running, now)) })}
      </p>
      {!readOnly && (
        <details className="fold">
          <summary>{t('flags.score.adjust')}</summary>
          <div className="field-row">
            <select value={teamId} onChange={(e) => setTeamId(e.target.value)} aria-label={t('flags.owner')}>
              {teams.map((tm) => <option key={tm.id} value={tm.id}>{tm.name}</option>)}
            </select>
            <input type="number" min={1} max={1_000_000} value={amount} onChange={(e) => setAmount(Number(e.target.value))} aria-label={t('flags.score.points')} style={{ width: '6rem' }} />
            <input value={reason} maxLength={120} placeholder={t('flags.score.reason')} onChange={(e) => setReason(e.target.value)} aria-label={t('flags.score.reason')} />
            <button className="btn" disabled={!reason.trim()} onClick={() => send(1)}>+ {t('flags.score.add')}</button>
            <button className="btn" disabled={!reason.trim()} onClick={() => send(-1)}>− {t('flags.score.remove')}</button>
          </div>
          <button className="btn btn-danger" onClick={() => confirm(t('flags.score.resetConfirm')) && void onReset()}>{t('flags.score.reset')}</button>
        </details>
      )}
    </div>
  );
}
