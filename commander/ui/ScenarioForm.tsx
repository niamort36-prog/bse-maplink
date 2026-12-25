import { useId, useState, type FormEvent } from 'react';
import { isRevealed, type HiddenLine, type Settings } from '../src/profile';
import type { Side } from '../src/protocol';
import { send, useCommand } from './client';

export function ScenarioForm({ side, settings }: { side: Side; settings: Settings }) {
  const id = useId();
  const { busy, error, run } = useCommand();
  const [draft, setDraft] = useState<Partial<Pick<Settings, 'knows' | 'believes'>>>({});
  const [line, setLine] = useState({ text: '', at: '' });
  const now = Date.now();
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await send(side, 'settings', draft);
      setDraft({});
    });
  };
  const setLines = (ignores: HiddenLine[]) => run(() => send(side, 'settings', { ignores }));
  const add = (e: FormEvent) => {
    e.preventDefault();
    const revealAt = line.at ? new Date(line.at).toISOString() : null;
    void setLines([...settings.ignores, { id: crypto.randomUUID(), text: line.text.trim(), revealAt, revealed: false }]).then((ok) => ok && setLine({ text: '', at: '' }));
  };

  return (
    <>
      <form onSubmit={save}>
        <div className="field">
          <label htmlFor={`${id}-knows`}>Il sait</label>
          <textarea id={`${id}-knows`} rows={5} maxLength={6000} placeholder="Briefing, objectifs, moyens, règles" value={draft.knows ?? settings.knows} onChange={(e) => setDraft({ ...draft, knows: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-believes`}>Il croit à tort (faux)</label>
          <textarea id={`${id}-believes`} rows={3} maxLength={2000} value={draft.believes ?? settings.believes} onChange={(e) => setDraft({ ...draft, believes: e.target.value })} />
          <span className="hint">Envoyé à l'IA comme si c'était vrai. Jamais au sujet de la sécurité.</span>
        </div>
        <button className="btn btn-primary" disabled={busy || !Object.keys(draft).length}>Enregistrer</button>
      </form>
      <h3>Il ignore</h3>
      <p className="small dim">Vos notes : elles ne partent jamais vers l'IA, sauf une ligne que vous révélez ou dont l'heure est venue.</p>
      <ul className="rows">
        {settings.ignores.map((l) => (
          <li key={l.id} className="secret-line">
            <span>
              {l.text}
              <span className="hint"> {isRevealed(l, now) ? 'Révélé' : l.revealAt ? `Révélé le ${new Date(l.revealAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}</span>
            </span>
            <span className="row-actions">
              {!isRevealed(l, now) && <button className="btn" disabled={busy} onClick={() => void setLines(settings.ignores.map((x) => (x.id === l.id ? { ...x, revealed: true } : x)))}>Révéler</button>}
              <button className="btn" disabled={busy} onClick={() => void setLines(settings.ignores.filter((x) => x.id !== l.id))}>Effacer</button>
            </span>
          </li>
        ))}
      </ul>
      <form className="hidden-add" onSubmit={add}>
        <div className="field">
          <label htmlFor={`${id}-line`}>Nouvelle ligne</label>
          <input id={`${id}-line`} required maxLength={500} value={line.text} onChange={(e) => setLine({ ...line, text: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-at`}>Révéler à (facultatif)</label>
          <input id={`${id}-at`} type="datetime-local" value={line.at} onChange={(e) => setLine({ ...line, at: e.target.value })} />
        </div>
        <button className="btn" disabled={busy}>Ajouter</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
