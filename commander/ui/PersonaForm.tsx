import { useId, useState, type FormEvent } from 'react';
import { DOCTRINE, STYLES, type Persona, type Style } from '../src/profile';
import type { AppView, Side } from '../src/protocol';
import { send, useCommand } from './client';

const CURSORS = [
  { key: 'listening', low: 'Autoritaire', high: 'À l\'écoute' },
  { key: 'boldness', low: 'Prudent', high: 'Audacieux' },
  { key: 'warmth', low: 'Froid', high: 'Chaleureux' },
] as const;

export function PersonaForm({ side, saved, personas }: { side: Side; saved: Persona; personas: AppView['personas'] }) {
  const id = useId();
  const { busy, error, run } = useCommand();
  /** Brouillon tant que l'orga n'a pas enregistré ; sinon l'écran suit le module. */
  const [draft, setDraft] = useState<Persona | null>(null);
  const [name, setName] = useState('');
  const p = draft ?? saved;
  const set = (patch: Partial<Persona>) => setDraft({ ...p, ...patch });
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await send(side, 'settings', { persona: p });
      setDraft(null);
    });
  };
  const names = Object.keys(personas);

  return (
    <form onSubmit={save}>
      {names.length > 0 && (
        <div className="field">
          <label htmlFor={`${id}-load`}>Reprendre un profil enregistré</label>
          <select id={`${id}-load`} value="" onChange={(e) => personas[e.target.value] && setDraft(personas[e.target.value]!)}>
            <option value="">Choisir…</option>
            {names.map((n) => <option key={n}>{n}</option>)}
          </select>
        </div>
      )}
      <div className="field">
        <label htmlFor={`${id}-style`}>Style de jeu</label>
        <select id={`${id}-style`} value={p.style} onChange={(e) => set({ style: e.target.value as Style })}>
          {STYLES.map((s) => <option key={s} value={s}>{DOCTRINE[s].label}</option>)}
        </select>
        <span className="hint">{DOCTRINE[p.style].conduct}</span>
      </div>
      {CURSORS.map(({ key, low, high }) => (
        <div key={key} className="cursor">
          <span>{low}</span>
          <input type="range" min={0} max={10} aria-label={`${low} ou ${high.toLowerCase()}`} value={p[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} />
          <span>{high}</span>
        </div>
      ))}
      <div className="field">
        <label htmlFor={`${id}-voice`}>Façon de parler</label>
        <textarea id={`${id}-voice`} rows={2} maxLength={1000} placeholder="Tics de langage, humour, vocabulaire" value={p.voice} onChange={(e) => set({ voice: e.target.value })} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-role`}>Inspiré d'une personne réelle (facultatif)</label>
        <div className="talk">
          <input id={`${id}-role`} maxLength={80} value={p.roleName} onChange={(e) => set({ roleName: e.target.value })} />
          <button
            type="button" className="btn" disabled={busy || p.roleName.trim().length < 2}
            onClick={() => void run(async () => {
              const { sheet } = await send<{ sheet: string }>(side, 'portrait', { name: p.roleName });
              setDraft({ ...p, role: sheet });
            })}
          >
            {busy ? 'Patientez…' : 'Proposer une fiche'}
          </button>
        </div>
      </div>
      {(p.roleName || p.role) && (
        <div className="field">
          <label htmlFor={`${id}-sheet`}>Fiche, à relire avant d'enregistrer</label>
          <textarea id={`${id}-sheet`} rows={7} maxLength={3000} value={p.role} onChange={(e) => set({ role: e.target.value })} />
          <span className="hint">Le modèle se trompe parfois : c'est votre version qui compte. Seule cette fiche est suivie, pas le nom seul.</span>
        </div>
      )}
      <div className="row-actions">
        <button className="btn btn-primary" disabled={busy || !draft}>Enregistrer</button>
        {draft && <button type="button" className="btn" onClick={() => setDraft(null)}>Annuler</button>}
      </div>
      <div className="field reuse">
        <label htmlFor={`${id}-name`}>Garder ce profil pour une autre partie</label>
        <div className="talk">
          <input id={`${id}-name`} maxLength={60} placeholder="Nom du profil" list={`${id}-names`} value={name} onChange={(e) => setName(e.target.value)} />
          <datalist id={`${id}-names`}>{names.map((n) => <option key={n} value={n} />)}</datalist>
          <button type="button" className="btn" disabled={busy || !name.trim()} onClick={() => void run(async () => { await send(null, 'personas', { name, persona: p }); setName(''); })}>Garder</button>
          {personas[name.trim()] && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void run(async () => { await send(null, 'personas', { name, persona: null }); setName(''); })}>Effacer</button>}
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
