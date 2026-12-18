import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Game, MedicGame, MedicLink, Team } from '@bse/shared';
import { api } from '../api/client';

/**
 * Connecteur BSE Médical (D103), onglet « Intégrations », replié tant qu'il ne sert
 * pas : code de la partie BSE Médical (mode multi, liaison en ligne), puis équipe
 * BSE Médical rattachée à chaque équipe. Les joueurs des équipes rattachées ont le
 * bouton médical.
 */
export function MedicLinkPanel({ game, teams, readOnly, run, onSaved }: { game: Game; teams: Team[]; readOnly: boolean; run: (fn: () => Promise<unknown>) => Promise<void>; onSaved?: (g: Game) => void }) {
  const { t } = useTranslation();
  const [link, setLink] = useState<MedicLink>(game.medicLink);
  const [medic, setMedic] = useState<MedicGame | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setLink(game.medicLink), [game.medicLink]);

  const read = async (code: string) => {
    setError(null);
    try {
      setMedic(await api<MedicGame>(`/games/${game.id}/medic-link/game?code=${encodeURIComponent(code)}`));
    } catch (e) {
      setMedic(null);
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    if (game.medicLink.code) void read(game.medicLink.code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.id, game.medicLink.code]);

  const save = (next: MedicLink) =>
    run(async () => {
      const g = await api<Game>(`/games/${game.id}`, { method: 'PATCH', body: { medicLink: next } });
      onSaved?.(g);
      setLink(g.medicLink);
    });
  const dirty = JSON.stringify(link) !== JSON.stringify(game.medicLink);
  const linked = Object.keys(link.teams).length;

  return (
    <details className="panel fold medic-link" open={game.medicLink.enabled || undefined}>
      <summary>
        <h2 style={{ margin: 0, display: 'inline' }}>BSE Médical</h2>
        {game.medicLink.enabled && <span className="dim"> · {t('medic.linkedTo', { code: game.medicLink.code })}</span>}
      </summary>
      <div className="stack" style={{ marginTop: '0.6rem' }}>
        <p className="hint" style={{ margin: 0 }}>{t('medic.hint')}</p>
        <div className="field">
          <label htmlFor="medic-code">{t('medic.code')}</label>
          <div className="field-row">
            <input
              id="medic-code"
              className="data"
              value={link.code}
              disabled={readOnly}
              maxLength={64}
              placeholder="TM32-…"
              onChange={(e) => {
                setLink({ ...link, code: e.target.value.trim() });
                setMedic(null);
              }}
            />
            <button className="btn" disabled={!link.code} onClick={() => void read(link.code)}>{t('medic.read')}</button>
          </div>
          <span className="hint">{t('medic.codeHint')}</span>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {medic && (
          <>
            <p style={{ margin: 0 }}>
              <strong>{medic.name}</strong> {medic.closed && <span className="error">· {t('medic.closed')}</span>}
            </p>
            {medic.teams.length === 0 && <p className="hint">{t('medic.noTeams')}</p>}
            {teams.map((tm) => (
              <label key={tm.id} className="field-row">
                <span aria-hidden style={{ display: "inline-block", width: 12, height: 12, borderRadius: 2, background: tm.color }} /> {tm.name} →{' '}
                <select
                  value={link.teams[tm.id] ?? ''}
                  disabled={readOnly}
                  onChange={(e) => {
                    const next = { ...link.teams };
                    if (e.target.value) next[tm.id] = e.target.value;
                    else delete next[tm.id];
                    setLink({ ...link, teams: next });
                  }}
                >
                  <option value="">{t('medic.noButton')}</option>
                  {medic.teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </label>
            ))}
          </>
        )}
        <label className="check">
          <input type="checkbox" checked={link.showWhileTreating} disabled={readOnly} onChange={(e) => setLink({ ...link, showWhileTreating: e.target.checked })} /> {t('medic.showWhileTreating')}
        </label>
        <span className="hint">{t('medic.showWhileTreatingHint')}</span>
        <div className="field-row">
          {game.medicLink.enabled ? (
            <>
              <button className="btn btn-primary" disabled={readOnly || !dirty || !link.code} onClick={() => void save({ ...link, enabled: true })}>{t('medic.save')}</button>
              <button className="btn btn-danger" disabled={readOnly} onClick={() => void save({ ...link, enabled: false })}>{t('medic.disconnect')}</button>
            </>
          ) : (
            <button className="btn btn-primary" disabled={readOnly || !medic || linked === 0} onClick={() => void save({ ...link, enabled: true })}>{t('medic.connect')}</button>
          )}
        </div>
      </div>
    </details>
  );
}
