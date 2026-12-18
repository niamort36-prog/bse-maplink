import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LiveSnapshot, PlayerProfile, RefereeNote, RefereeNoteKind } from '@bse/shared';
import { api } from '../api/client';
import { errorMessage } from '../ui/errors';
import { hhmm } from '../objects/render';

type Target = { membershipId: string; unitId: null; name: string } | { membershipId: null; unitId: string; name: string };

/**
 * Arbitrage (D93), fenêtre du Marshall : être visible ou non des joueurs, et noter
 * un joueur ou une unité choisie dans l'ORBAT (bon point ou avertissement, avec un
 * mot). Le serveur l'écrit au journal et prévient qui est noté.
 */
export function RefereePanel({
  profile,
  snapshot,
  onVisibility,
  onLocate,
  onClose,
}: {
  profile: PlayerProfile;
  snapshot: LiveSnapshot | null;
  onVisibility: (profile: PlayerProfile) => void;
  onLocate: (lon: number, lat: number) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const gameId = profile.game.id;
  const [target, setTarget] = useState<Target | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [notes, setNotes] = useState<RefereeNote[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api<RefereeNote[]>(`/games/${gameId}/referee-notes`, { as: 'player' }).then((list) => live && setNotes(list), () => {});
    return () => {
      live = false;
    };
  }, [gameId]);

  const run = async (fn: () => Promise<void>) => {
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

  const toggleVisible = () =>
    run(async () => {
      const next = await api<PlayerProfile>(`/games/${gameId}/marshal/visibility`, { as: 'player', method: 'PUT', body: { visible: !profile.marshalVisible } });
      onVisibility(next);
    });

  const give = (kind: RefereeNoteKind) =>
    target &&
    run(async () => {
      const created = await api<RefereeNote>(`/games/${gameId}/referee-notes`, {
        as: 'player',
        method: 'POST',
        body: { kind, membershipId: target.membershipId, unitId: target.unitId, note: note.trim() || null },
      });
      setNotes((list) => [created, ...list]);
      setDone(t(kind === 'good' ? 'referee.goodGiven' : 'referee.warningGiven', { name: created.targetName }));
      setNote('');
      setTarget(null);
    });

  // L'ORBAT de toute la partie : équipes, unités (indentées), joueurs sous leur unité.
  const tree = useMemo(() => {
    if (!snapshot) return [];
    const players = snapshot.members.filter((m) => !m.marshal);
    return snapshot.teams.map((team) => {
      const rows: Array<{ key: string; depth: number; target: Target; position: [number, number] | null; unit: boolean }> = [];
      const walk = (parentId: string | null, depth: number) => {
        for (const u of snapshot.units.filter((x) => x.teamId === team.id && x.parentId === parentId)) {
          rows.push({ key: u.id, depth, target: { membershipId: null, unitId: u.id, name: u.name }, position: null, unit: true });
          for (const m of players.filter((p) => p.unitId === u.id)) {
            rows.push({ key: m.membershipId, depth: depth + 1, target: { membershipId: m.membershipId, unitId: null, name: m.callsign || m.nickname }, position: m.position ? [m.position.lon, m.position.lat] : null, unit: false });
          }
          walk(u.id, depth + 1);
        }
      };
      walk(null, 0);
      for (const m of players.filter((p) => p.teamId === team.id && !p.unitId)) {
        rows.push({ key: m.membershipId, depth: 0, target: { membershipId: m.membershipId, unitId: null, name: m.callsign || m.nickname }, position: m.position ? [m.position.lon, m.position.lat] : null, unit: false });
      }
      return { team, rows };
    });
  }, [snapshot]);

  const selected = (row: Target) => target && (row.membershipId ? row.membershipId === target.membershipId : row.unitId === target.unitId);

  return (
    <div className="player-panel" role="dialog" aria-label={t('referee.title')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{t('referee.title')}</h2>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      <label className="check">
        <input type="checkbox" checked={Boolean(profile.marshalVisible)} disabled={busy} onChange={() => void toggleVisible()} />
        <span>{t('referee.visible')}</span>
      </label>
      <p className="hint">{t(profile.marshalVisible ? 'referee.visibleHint' : 'referee.hiddenHint')}</p>

      {error && <p className="error" role="alert">{error}</p>}
      {done && <p className="hint" role="status">{done}</p>}

      <h3 style={{ margin: '0.75rem 0 0.25rem' }}>{t('referee.pick')}</h3>
      {!snapshot && <p className="dim">{t('common.loading')}</p>}
      <div className="referee-tree">
        {tree.map(({ team, rows }) => (
          <fieldset key={team.id} className="referee-team">
            <legend><span className="swatch" style={{ background: team.color }} /> {team.name}</legend>
            {rows.length === 0 && <p className="dim">{t('referee.emptyTeam')}</p>}
            {rows.map((r) => (
              <div key={r.key} className="referee-row" style={{ paddingLeft: `${r.depth * 14}px` }}>
                <button className={`link-button${r.unit ? ' referee-unit' : ''}`} aria-pressed={Boolean(selected(r.target))} onClick={() => setTarget(selected(r.target) ? null : r.target)}>
                  {r.target.name}
                </button>
                {r.position && (
                  <button className="link-button dim" onClick={() => onLocate(r.position![0], r.position![1])} aria-label={t('referee.locate', { name: r.target.name })}>⌖</button>
                )}
              </div>
            ))}
          </fieldset>
        ))}
      </div>

      {target && (
        <div className="referee-give">
          <strong>{target.name}</strong>
          <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder={t('referee.notePlaceholder')} aria-label={t('referee.note')} />
          <div className="row-actions">
            <button className="btn btn-primary" disabled={busy} onClick={() => void give('good')}>{t('referee.good')}</button>
            <button className="btn btn-danger" disabled={busy} onClick={() => void give('warning')}>{t('referee.warning')}</button>
          </div>
        </div>
      )}

      {notes.length > 0 && (
        <details className="fold">
          <summary>{t('referee.history', { count: notes.length })}</summary>
          <ul className="rows">
            {notes.map((n) => (
              <li key={n.id} className="row">
                <span className={n.kind === 'warning' ? 'referee-warning' : 'referee-good'}>{t(n.kind === 'good' ? 'referee.good' : 'referee.warning')}</span>
                <span>
                  <strong>{n.targetName}</strong>
                  {n.note && <span className="dim"> · {n.note}</span>}
                  <span className="data dim"> · {hhmm(n.createdAt)} · {n.byName}</span>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** Bons points et avertissements reçus (joueur), empilés en haut comme les alertes de zone. */
export function RefereeAlerts({ notes, onDismiss }: { notes: Array<RefereeNote & { key: string }>; onDismiss: (key: string) => void }) {
  const { t } = useTranslation();
  if (notes.length === 0) return null;
  return (
    <div className="zone-alerts" role="alert">
      {notes.map((n) => (
        <div key={n.key} className={`zone-alert referee-alert-${n.kind}`}>
          <button className="zone-alert-body" onClick={() => onDismiss(n.key)} aria-label={t('zones.dismissAlert')}>
            <span aria-hidden>{n.kind === 'good' ? '+' : '!'}</span>
            <span>
              <strong>{t(n.kind === 'good' ? 'referee.receivedGood' : 'referee.receivedWarning', { name: n.byName })}</strong>{' '}
              <span className="data dim">{hhmm(n.createdAt)}</span>
              <br />
              {n.unitId ? `${n.targetName} · ` : ''}
              {n.note}
            </span>
          </button>
        </div>
      ))}
    </div>
  );
}
