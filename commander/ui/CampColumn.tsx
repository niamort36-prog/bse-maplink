import { useState, type FormEvent } from 'react';
import type { CampView, Entry } from '../src/protocol';
import type { Settings } from '../src/profile';
import { LINK_LABEL, linkStatus, send, useCommand } from './client';

const LIMITS_LABEL = { playArea: 'Zone de jeu', bounds: 'Emprise', combat: 'Zone de combat' } as const;
const ENTRY_LABEL: Record<Entry['kind'], string> = { received: 'Reçu', decided: 'Décidé', proposed: 'Proposé', sent: 'Envoyé', refused: 'Refusé', alert: 'Urgence', error: 'Panne' };
const MODE_LABEL: Record<Settings['mode'], string> = { mute: 'Muet', validation: 'Validation', autonomous: 'Autonome' };
/** Ce qu'il fait en ce moment, en une phrase. */
function statusText({ settings: { mode }, silence, thinking, held }: CampView): string {
  if (mode === 'mute') return 'Il ne dit rien et ne lit rien, sauf une urgence réelle.';
  if (silence) return `Il se tait : ${silence}.`;
  if (held) return 'Urgence à l\'écran : il ne prend aucune initiative, et tout ordre attend votre clic, jusqu\'à ce que vous la fermiez.';
  if (thinking) return 'Il réfléchit…';
  return mode === 'autonomous' ? 'Il parle, ordonne et pose ses marqueurs seul, sans votre accord.' : 'Il parle seul ; ordres et marqueurs attendent votre clic.';
}
const time = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

export function CampColumn({ camp }: { camp: CampView }) {
  const { busy, error, run } = useCommand();
  const [text, setText] = useState('');
  const { mode } = camp.settings;
  const talk = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await send(camp.side, 'talk', { text });
      setText('');
    });
  };
  const decide = (id: string, accept: boolean) => void run(() => send(camp.side, 'decide', { id, accept }));

  return (
    <section className="panel camp">
      <div className="topbar">
        <h2>{camp.state?.profile.team?.name ?? `Commandant ${camp.side}`}</h2>
        <span className="badge" data-status={linkStatus(camp.link)}>{LINK_LABEL[camp.link]}</span>
      </div>
      <p className="dim small">Limites : {camp.limits.source ? LIMITS_LABEL[camp.limits.source] : 'aucune, à tracer dans la console de MapLink'}</p>
      {camp.error && <p className="notice small">{camp.error}</p>}

      <div className="modes" role="group" aria-label="Mode de l'IA">
        {(Object.keys(MODE_LABEL) as Settings['mode'][]).map((m) => (
          <button key={m} className="btn" aria-pressed={mode === m} disabled={busy} onClick={() => mode !== m && void run(() => send(camp.side, 'settings', { mode: m }))}>{MODE_LABEL[m]}</button>
        ))}
      </div>
      <p className="small dim">
        {statusText(camp)}
      </p>

      {camp.proposals.length > 0 && (
        <ul className="rows proposals" aria-label="À valider">
          {camp.proposals.map((p) => (
            <li key={p.id}>
              <span>{p.plan.text}</span>
              <span className="row-actions">
                <button className="btn btn-primary" disabled={busy} onClick={() => decide(p.id, true)}>Valider</button>
                <button className="btn" disabled={busy} onClick={() => decide(p.id, false)}>Refuser</button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <form className="talk" onSubmit={talk}>
        <input aria-label="Parler au commandant" placeholder="Donner une consigne au commandant" maxLength={500} required value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn" disabled={busy || mode === 'mute'}>Envoyer</button>
      </form>
      {error && <p className="error small" role="alert">{error}</p>}

      {camp.plan && (
        <details className="fold" open>
          <summary>Plan de mission</summary>
          <pre className="summary" tabIndex={0}>{camp.plan}</pre>
        </details>
      )}

      <h3>Journal</h3>
      <ul className="rows feed">
        {[...camp.journal].reverse().map((e) => (
          <li key={e.id} data-kind={e.kind}>
            <span className="data dim">{time(e.at)}</span> <strong>{ENTRY_LABEL[e.kind]}</strong> {e.text}
          </li>
        ))}
        {!camp.journal.length && <li className="dim">Rien encore. Il répond si un joueur l'appelle par son indicatif, lui écrit en privé ou lui pose une question dans « Commandement », et réagit seul aux contacts, touchés, drapeaux et alertes.</li>}
      </ul>
      <details className="fold">
        <summary>Mémoire de l'événement</summary>
        {camp.chronicle.summary && <p className="small">Résumé jusqu'à {time(new Date(camp.chronicle.until).toISOString())} : {camp.chronicle.summary}</p>}
        <ul className="rows feed">
          {[...camp.chronicle.facts].reverse().map((f) => (
            <li key={f.at}>
              <span className="data dim">{time(new Date(f.at).toISOString())}</span> {f.text}
            </li>
          ))}
          {!camp.chronicle.facts.length && <li className="dim">Rien encore. Les ordres, signalements, comptes rendus, pertes et drapeaux s'y notent seuls.</li>}
        </ul>
      </details>
      <details className="fold">
        <summary>Ce que l'IA reçoit</summary>
        <pre className="summary" tabIndex={0}>{camp.summary}</pre>
        {camp.notes.length > 0 && <pre className="summary">{`NOTES\n${camp.notes.join('\n')}`}</pre>}
      </details>
    </section>
  );
}
