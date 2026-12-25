import { Fragment, useState } from 'react';
import type { AppView } from '../src/protocol';
import { send, useCommand } from './client';
import { campName } from './mapTools';

const seconds = (ms: number) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;

export function BrainPanel({ view }: { view: AppView }) {
  const { brain } = view;
  const { busy, error, run } = useCommand();
  const [words, setWords] = useState<string | null>(null);
  const installed = brain.models.includes(brain.suggested);
  return (
    <section className="panel brain">
      <div className="topbar">
        <h2>Cerveau</h2>
        <span className="badge" data-status={brain.up ? 'online' : 'offline'}>{brain.up ? (brain.busy ? 'Ollama réfléchit' : 'Ollama prêt') : 'Ollama ne répond pas'}</span>
      </div>
      {!brain.up && <p className="notice">Lancez Ollama sur ce PC. Tant qu'il est arrêté, les commandants se taisent.</p>}
      {brain.error && <p className="error small">{brain.error}</p>}
      <div className="field">
        <label htmlFor="model">Modèle</label>
        <select id="model" disabled={busy || !brain.models.length} value={brain.model ?? ''} onChange={(e) => void run(() => send(null, 'brain', { model: e.target.value }))}>
          {!brain.models.length && <option value="">Aucun modèle installé</option>}
          {brain.models.map((m) => <option key={m}>{m}</option>)}
        </select>
        <span className="hint">
          {brain.gpuGb ? `Carte graphique de ${brain.gpuGb} Go, ` : 'Carte graphique NVIDIA non trouvée, '}modèle conseillé : {brain.suggested}
          {!installed && <>, à installer avec <code>ollama pull {brain.suggested}</code></>}.
          {brain.lastMs !== null && ` Dernière réponse en ${seconds(brain.lastMs)}.`}
        </span>
      </div>
      {view.camps.some((c) => brain.delays[c.side]) && (
        <dl className="facts">
          {view.camps.map((c) => {
            const d = brain.delays[c.side];
            return d && (
              <Fragment key={c.side}>
                <dt>Délai, {campName(c)}</dt>
                <dd>{seconds(d.meanMs)} en moyenne, dont {seconds(d.waitMs)} à attendre son tour ; {seconds(d.worstMs)} au pire ({d.count} réponse{d.count > 1 ? 's' : ''})</dd>
              </Fragment>
            );
          })}
        </dl>
      )}
      <details className="fold">
        <summary>Mots d'urgence réelle</summary>
        <p className="small dim">
          Un message qui contient un de ces mots ne va jamais à l'IA : le joueur reçoit une consigne fixe et l'orga est prévenu. Un par ligne. « blessé » en fait partie : retirez-le seulement si vos joueurs l'emploient pour le jeu.
        </p>
        <textarea aria-label="Mots d'urgence réelle" rows={8} value={words ?? view.emergencyWords.join('\n')} onChange={(e) => setWords(e.target.value)} />
        <button
          className="btn" disabled={busy || words === null}
          onClick={() => void run(async () => {
            await send(null, 'brain', { emergencyWords: (words ?? '').split('\n').map((w) => w.trim()).filter(Boolean) });
            setWords(null);
          })}
        >
          Enregistrer
        </button>
      </details>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
