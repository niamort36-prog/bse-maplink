import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { Map as MlMap } from 'maplibre-gl';
import { gameReport, unitReports, MVP_POINTS, type ReplayMeta, type TrackPoint } from '@bse/shared';
import { formatDistance } from '../objects/geometry';
import { useSettings } from '../state/settings';
import { describeEntry } from '../zones/JournalPanel';
import { captureMap } from '../map/capture';
import bseLogo from '../app/assets/bse-logo.png';

/** Sections du bilan, dans l'ordre du document ; la couverture est toujours là. */
export const AAR_SECTIONS = ['summary', 'timeline', 'snapshots', 'heatmap', 'perks', 'players', 'units', 'journal', 'chat'] as const;
export type AarSection = (typeof AAR_SECTIONS)[number];

interface Shot {
  id: string;
  at: number;
  caption: string;
  img: string;
}

const hm = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
};

/**
 * Bilan PDF de fin de partie (AAR, D97) : l'orga choisit les sections, capture la
 * carte aux moments voulus (et la carte de chaleur), puis imprime en PDF. Tout se
 * calcule ici depuis le replay ; rien ne part au serveur.
 */
export function AarPanel({
  meta,
  tracks,
  version,
  complete,
  colors,
  nameOf,
  teamNameOf,
  map,
  t,
  captureHeat,
}: {
  meta: ReplayMeta;
  tracks: ReadonlyMap<string, readonly TrackPoint[]>;
  version: number;
  complete: boolean;
  colors: ReadonlyMap<string, string>;
  nameOf: (membershipId: string) => string;
  teamNameOf: (teamId: string) => string;
  map: MlMap | null;
  /** Instant affiché par le replay. */
  t: number;
  /** Carte de chaleur de toute la partie, capturée puis la vue remise en état. */
  captureHeat: () => Promise<string | null>;
}) {
  const { t: tr, i18n } = useTranslation();
  const unit = useSettings((s) => s.distanceUnit);
  const [sections, setSections] = useState<Set<AarSection>>(() => new Set(AAR_SECTIONS.filter((s) => s !== 'journal')));
  const [shots, setShots] = useState<Shot[]>([]);
  const [heat, setHeat] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState(false);
  const report = useMemo(
    () => gameReport({ from: meta.from, to: meta.to, members: meta.members, events: meta.events, perks: meta.perks, tracks }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [meta, tracks, version],
  );
  const units = useMemo(() => unitReports(report.players, meta.members, meta.units), [report, meta.members, meta.units]);
  const hms = (ms: number | string) => new Date(ms).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' });
  const dist = (m: number) => formatDistance(m, unit);
  const toggle = (s: AarSection) =>
    setSections((cur) => {
      const next = new Set(cur);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });

  const shoot = async () => {
    if (!map) return;
    setBusy(true);
    try {
      const img = await captureMap(map);
      setShots((s) => [...s, { id: crypto.randomUUID(), at: t, caption: '', img }].sort((a, b) => a.at - b.at));
    } finally {
      setBusy(false);
    }
  };
  const shootHeat = async () => {
    setBusy(true);
    try {
      setHeat(await captureHeat());
    } finally {
      setBusy(false);
    }
  };
  const print = () => {
    setPrinting(true);
    // Le temps que les images de la feuille se décodent avant l'impression.
    window.setTimeout(() => {
      window.print();
      setPrinting(false);
    }, 600);
  };

  const has = (s: AarSection) => sections.has(s);
  const unitName = (id: string) => meta.units.find((u) => u.id === id)?.name ?? '';
  const swatch = (teamId: string | null) => <span className="aar-swatch" style={{ background: (teamId && colors.get(teamId)) || '#888' }} />;
  const date = new Date(meta.from).toLocaleDateString(i18n.language, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const footer = <p className="aar-foot">BSE MapLink — {meta.game.name}</p>;

  const sheet = (
    <div className="aar-sheet">
      <section className="aar-cover">
        <img src={bseLogo} alt="Bravo Sierra Events" className="aar-logo" />
        <p className="aar-brand">BSE MapLink</p>
        <p className="aar-kicker">{tr('aar.docTitle')}</p>
        <h1>{meta.game.name}</h1>
        <p>{date}</p>
        <p>
          {hms(meta.from)} – {hms(meta.to)} · {tr('report.duration')} {hm(report.durationMs)}
        </p>
        <ul className="aar-teams">
          {meta.teams.map((x) => (
            <li key={x.id}>
              {swatch(x.id)} {x.name} — {tr('aar.playerCount', { count: meta.members.filter((m) => m.teamId === x.id).length })}
            </li>
          ))}
        </ul>
      </section>

      {has('summary') && (
        <section className="aar-page">
          <h2>{tr('aar.sections.summary')}</h2>
          {report.mvp && (
            <p className="aar-mvp">
              {tr('report.mvp')} : <strong>{nameOf(report.mvp.membershipId)}</strong> ({teamNameOf(report.mvp.teamId ?? '')}) — {tr('report.points', { count: report.mvp.points })}
            </p>
          )}
          <table>
            <thead>
              <tr><th>{tr('report.teams')}</th><th>{tr('report.players')}</th><th>{tr('report.distance')}</th><th>{tr('report.captures')}</th><th>{tr('report.objectives')}</th><th>{tr('report.perks')}</th><th>{tr('report.hits')}</th></tr>
            </thead>
            <tbody>
              {report.teams.map((x) => (
                <tr key={x.teamId}>
                  <td>{swatch(x.teamId)} {teamNameOf(x.teamId)}</td><td>{x.players}</td><td>{dist(x.distanceM)}</td><td>{x.captures}</td><td>{x.objectives}</td><td>{x.perks}</td><td>{x.hits}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="aar-note">{tr('report.mvpRule', MVP_POINTS)}</p>
          {footer}
        </section>
      )}

      {has('timeline') && report.timeline.length > 0 && (
        <section className="aar-page">
          <h2>{tr('aar.sections.timeline')}</h2>
          <ul className="aar-list">
            {report.timeline.map((e) => (
              <li key={e.id}><span className="aar-time">{hms(e.occurredAt)}</span> {describeEntry(e, nameOf, tr, teamNameOf)}</li>
            ))}
          </ul>
          {footer}
        </section>
      )}

      {has('snapshots') &&
        shots.map((s) => (
          <section key={s.id} className="aar-page aar-shot">
            <h2>{tr('aar.snapshotAt', { time: hms(s.at) })}</h2>
            {s.caption && <p>{s.caption}</p>}
            <img src={s.img} alt="" />
            {footer}
          </section>
        ))}

      {has('heatmap') && heat && (
        <section className="aar-page aar-shot">
          <h2>{tr('aar.sections.heatmap')}</h2>
          <p className="aar-note">{tr('aar.heatHint')}</p>
          <img src={heat} alt="" />
          {footer}
        </section>
      )}

      {has('perks') && report.perks.length > 0 && (
        <section className="aar-page">
          <h2>{tr('aar.sections.perks')}</h2>
          <table>
            <thead><tr><th>{tr('report.teams')}</th><th>{tr('report.perks')}</th><th>×</th><th>{tr('aar.jammed')}</th></tr></thead>
            <tbody>
              {report.perks.map((u) => (
                <tr key={`${u.teamId}:${u.perkId}`}><td>{swatch(u.teamId)} {teamNameOf(u.teamId)}</td><td>{tr(`perks.ids.${u.perkId}`)}</td><td>{u.count}</td><td>{u.neutralized}</td></tr>
              ))}
            </tbody>
          </table>
          {footer}
        </section>
      )}

      {has('players') && (
        <section className="aar-page">
          <h2>{tr('aar.sections.players')}</h2>
          <table>
            <thead>
              <tr><th>{tr('report.players')}</th><th>{tr('aar.unit')}</th><th>{tr('report.distance')}</th><th>{tr('report.captures')}</th><th>{tr('report.objectives')}</th><th>{tr('report.perks')}</th><th>{tr('report.hits')}</th><th>{tr('report.pts')}</th></tr>
            </thead>
            <tbody>
              {report.players.map((p) => (
                <tr key={p.membershipId}>
                  <td>{swatch(p.teamId)} {nameOf(p.membershipId)}</td>
                  <td>{unitName(meta.members.find((m) => m.membershipId === p.membershipId)?.unitId ?? '')}</td>
                  <td>{dist(p.distanceM)}</td><td>{p.captures}</td><td>{p.objectives}</td><td>{p.perks}</td><td>{p.hits}</td><td>{p.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {footer}
        </section>
      )}

      {has('units') && units.length > 0 && (
        <section className="aar-page">
          <h2>{tr('aar.sections.units')}</h2>
          <table>
            <thead>
              <tr><th>{tr('aar.unit')}</th><th>{tr('report.players')}</th><th>{tr('report.distance')}</th><th>{tr('report.captures')}</th><th>{tr('report.objectives')}</th><th>{tr('report.perks')}</th><th>{tr('report.hits')}</th><th>{tr('report.pts')}</th></tr>
            </thead>
            <tbody>
              {units.map((u) => (
                <tr key={u.unitId}>
                  <td style={{ paddingLeft: `${4 + u.depth * 14}px` }}>{swatch(u.teamId)} {unitName(u.unitId)}</td>
                  <td>{u.players}</td><td>{dist(u.distanceM)}</td><td>{u.captures}</td><td>{u.objectives}</td><td>{u.perks}</td><td>{u.hits}</td><td>{u.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="aar-note">{tr('aar.unitsHint')}</p>
          {footer}
        </section>
      )}

      {has('journal') && (
        <section className="aar-page">
          <h2>{tr('aar.sections.journal')}</h2>
          <ul className="aar-list">
            {meta.events.map((e) => (
              <li key={e.id}><span className="aar-time">{hms(e.occurredAt)}</span> {describeEntry(e, nameOf, tr, teamNameOf)}</li>
            ))}
          </ul>
          {footer}
        </section>
      )}

      {has('chat') && meta.messages.length > 0 && (
        <section className="aar-page">
          <h2>{tr('aar.sections.chat')}</h2>
          <ul className="aar-list">
            {meta.messages.map((m) => (
              <li key={m.id}>
                <span className="aar-time">{hms(m.createdAt)}</span> <em>[{tr(`chat.channel.${m.channel}`)}]</em> <strong>{m.senderName}</strong> : {m.body}
              </li>
            ))}
          </ul>
          {footer}
        </section>
      )}
    </div>
  );

  return (
    <div className="panel stack">
      <p className="hint">{tr('aar.hint')}</p>
      {!complete && <p className="dim small">{tr('report.loading')}</p>}
      <fieldset className="field">
        <legend>{tr('aar.sectionsLabel')}</legend>
        {AAR_SECTIONS.map((s) => (
          <label key={s} className="check">
            <input type="checkbox" checked={sections.has(s)} onChange={() => toggle(s)} /> {tr(`aar.sections.${s}`)}
          </label>
        ))}
      </fieldset>
      <div className="stack">
        <button className="btn" disabled={!map || busy} onClick={() => void shoot()}>{tr('aar.capture', { time: hms(t) })}</button>
        <span className="hint">{tr('aar.captureHint')}</span>
        {shots.map((s) => (
          <div key={s.id} className="aar-thumb">
            <img src={s.img} alt="" />
            <div className="stack">
              <span className="data small">{hms(s.at)}</span>
              <input value={s.caption} maxLength={200} placeholder={tr('aar.caption')} onChange={(e) => setShots((all) => all.map((x) => (x.id === s.id ? { ...x, caption: e.target.value } : x)))} />
              <button className="link-button" onClick={() => setShots((all) => all.filter((x) => x.id !== s.id))}>{tr('aar.removeShot')}</button>
            </div>
          </div>
        ))}
        <button className="btn" disabled={!map || busy || !complete} onClick={() => void shootHeat()}>{heat ? tr('aar.heatAgain') : tr('aar.heatCapture')}</button>
        {heat && <img className="aar-thumb-img" src={heat} alt="" />}
      </div>
      <button className="btn btn-primary" disabled={busy || !complete} onClick={print}>{tr('aar.print')}</button>
      <p className="hint">{tr('aar.printHint')}</p>
      {printing && createPortal(sheet, document.body)}
    </div>
  );
}
