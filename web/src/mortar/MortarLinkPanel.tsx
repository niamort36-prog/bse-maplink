import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BSM_TEAMS, DEFAULT_MORTAR_LINK, mortarLinkOf, type Game, type MortarLink, type MortarState, type Team } from '@bse/shared';
import { api } from '../api/client';

/**
 * Connecteur BravoSierraMortar (D79), onglet « Intégrations » : code de session
 * BSM, équipe associée à chaque mortier, option « touché », ce que coupe un obus
 * IEM (D171 ; taille et durée des zones se règlent dans BSM), état de la liaison
 * et derniers tirs. Le serveur lit la session ; rien à régler côté BSM.
 */
export function MortarLinkPanel({ game, teams, readOnly, run, onSaved }: { game: Game; teams: Team[]; readOnly: boolean; run: (fn: () => Promise<unknown>) => Promise<void>; onSaved?: (g: Game) => void }) {
  const { t, i18n } = useTranslation();
  // Le site se publie avant le serveur : une liaison sans les réglages d'IEM (D171) prend ceux par défaut.
  const [link, setLink] = useState<MortarLink>(() => mortarLinkOf(game.mortarLink));
  const [state, setState] = useState<MortarState | null>(null);
  useEffect(() => setLink(mortarLinkOf(game.mortarLink)), [game.mortarLink]);

  const load = () => api<MortarState>(`/games/${game.id}/mortars`).then(setState).catch(() => undefined);
  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.id]);

  const save = (next: MortarLink) =>
    run(async () => {
      const g = await api<Game>(`/games/${game.id}`, { method: 'PATCH', body: { mortarLink: next } });
      onSaved?.(g);
      setLink(mortarLinkOf(g.mortarLink));
      setState(await api<MortarState>(`/games/${game.id}/mortar-link/sync`, { method: 'POST' }));
    });
  const dirty = JSON.stringify(link) !== JSON.stringify(mortarLinkOf(game.mortarLink));
  const teamName = (id: string | null) => teams.find((tm) => tm.id === id)?.name ?? '—';
  const time = (iso: string) => new Date(iso).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  return (
    <section className="panel stack">
      <h2 style={{ margin: 0 }}>BravoSierraMortar</h2>
      <p className="hint">{t('mortar.hint')}</p>
      <div className="field">
        <label htmlFor="bsm-session">{t('mortar.session')}</label>
        <input
          id="bsm-session"
          className="data"
          value={link.session}
          disabled={readOnly}
          maxLength={64}
          placeholder="op-frontline"
          onChange={(e) => setLink({ ...link, session: e.target.value.trim() })}
        />
        <span className="hint">{t('mortar.sessionHint')}</span>
      </div>
      {BSM_TEAMS.map((bsmTeam) => (
        <label key={bsmTeam} className="field-row">
          {t(`mortar.bsmTeam.${bsmTeam}`)} →{' '}
          <select value={link.teams[bsmTeam] ?? ''} disabled={readOnly} onChange={(e) => setLink({ ...link, teams: { ...link.teams, [bsmTeam]: e.target.value || null } })}>
            <option value="">{t('mortar.noTeam')}</option>
            {teams.map((tm) => <option key={tm.id} value={tm.id}>{tm.name}</option>)}
          </select>
        </label>
      ))}
      <label className="check">
        <input type="checkbox" checked={link.hitSetsStatus} disabled={readOnly} onChange={(e) => setLink({ ...link, hitSetsStatus: e.target.checked })} /> {t('mortar.hitSetsStatus')}
      </label>
      <div className="stack">
        <strong>{t('mortar.emp')}</strong>
        {(Object.keys(DEFAULT_MORTAR_LINK.emp) as Array<keyof MortarLink['emp']>).map((k) => (
          <label key={k} className="check">
            <input type="checkbox" checked={link.emp[k]} disabled={readOnly} onChange={(e) => setLink({ ...link, emp: { ...link.emp, [k]: e.target.checked } })} /> {t(`mortar.empCuts.${k}`)}
          </label>
        ))}
        <span className="hint">{t('mortar.zonesHint')}</span>
      </div>
      <div className="field-row">
        {game.mortarLink.enabled ? (
          <>
            <button className="btn btn-primary" disabled={readOnly || !dirty || !link.session} onClick={() => void save({ ...link, enabled: true })}>{t('mortar.save')}</button>
            <button className="btn btn-danger" disabled={readOnly} onClick={() => void save({ ...link, enabled: false })}>{t('mortar.disconnect')}</button>
          </>
        ) : (
          <button className="btn btn-primary" disabled={readOnly || !link.session} onClick={() => void save({ ...link, enabled: true })}>{t('mortar.connect')}</button>
        )}
      </div>
      {game.mortarLink.enabled && state?.sync && (
        <p className={state.sync.error ? 'error' : 'hint'} role="status">
          {state.sync.error ? t('mortar.syncError', { error: state.sync.error }) : state.sync.at ? t('mortar.syncOk', { at: time(state.sync.at) }) : t('mortar.syncWaiting')}
        </p>
      )}
      {game.mortarLink.enabled && state && (
        <>
          <p className="hint" style={{ margin: 0 }}>
            {state.mortars.length
              ? state.mortars.map((m) => `${t(`mortar.bsmTeam.${m.bsmTeam}`)} (${teamName(m.teamId)}) : ${m.position[1].toFixed(5)}, ${m.position[0].toFixed(5)}`).join(' · ')
              : t('mortar.noMortar')}
          </p>
          {state.shots.length > 0 && (
            <ul className="rows">
              {state.shots.slice(0, 8).map((s) => (
                <li key={s.id} className="row">
                  <span className="data">{time(s.impactAt)}</span> {t(`mortar.bsmTeam.${s.bsmTeam}`)} · {s.by ?? '?'} · {Math.round(s.radius)} m
                  <span className="dim">{(s.kind ?? 'he') === 'he' ? '' : ` · ${t(`mortar.kind.${s.kind}`)}`}{s.hits === null ? ` · ${t('mortar.inFlight')}` : (s.kind ?? 'he') === 'he' ? ` · ${t('mortar.hits', { count: s.hits })}` : ''}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
