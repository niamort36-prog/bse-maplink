import type { PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { REPLAY_MARKER_KINDS, REPLAY_SPEEDS, type ReplayMarkerKind } from '@bse/shared';

export const MARKER_COLORS: Record<ReplayMarkerKind, string> = {
  game: '#C9A23A',
  flag: '#3DDC97',
  perk: '#B57CFF',
  zone: '#FF9F1C',
  status: '#FF4D4D',
  medic: '#E8E8E8',
  alert: '#FFD24D',
};

export interface TimelineMarker {
  id: string;
  at: number;
  kind: ReplayMarkerKind;
  label: string;
}

interface Props {
  from: number;
  to: number;
  t: number;
  playing: boolean;
  speed: number;
  markers: readonly TimelineMarker[];
  hiddenKinds: ReadonlySet<ReplayMarkerKind>;
  onSeek: (t: number) => void;
  onPlay: (playing: boolean) => void;
  onSpeed: (speed: number) => void;
  onToggleKind: (kind: ReplayMarkerKind) => void;
  /** Découpe en cours de réglage (D124) : deux poignées à tirer, ce qui sera écarté est grisé. */
  trim?: { from: number; to: number; onMove: (edge: 'from' | 'to', at: number) => void };
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Durée écoulée depuis le début, « 1:05:09 ». */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

/** Piste de temps du replay (§3.8) : curseur, lecture, pas, vitesse, repères filtrables, horloge. */
export function Timeline({ from, to, t, playing, speed, markers, hiddenKinds, onSeek, onPlay, onSpeed, onToggleKind, trim }: Props) {
  const { t: tr, i18n } = useTranslation();
  const span = Math.max(1, to - from);
  const step = (ms: number) => onSeek(Math.min(to, Math.max(from, t + ms)));
  const clock = new Date(t);
  const pct = (at: number) => ((at - from) / span) * 100;
  const drag = (edge: 'from' | 'to') => (e: PointerEvent<HTMLButtonElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const box = e.currentTarget.parentElement!.getBoundingClientRect();
    trim?.onMove(edge, from + Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * span);
  };

  return (
    <div className="panel replay-timeline">
      <div className="replay-controls">
        <button className="btn" onClick={() => step(-60_000)} title={tr('replay.back1m')}>−1 min</button>
        <button className="btn" onClick={() => step(-10_000)} title={tr('replay.back10s')}>−10 s</button>
        <button className="btn btn-primary replay-play" onClick={() => onPlay(!playing)} aria-label={playing ? tr('replay.pause') : tr('replay.play')}>
          {playing ? '❚❚' : '▶'}
        </button>
        <button className="btn" onClick={() => step(10_000)} title={tr('replay.fwd10s')}>+10 s</button>
        <button className="btn" onClick={() => step(60_000)} title={tr('replay.fwd1m')}>+1 min</button>
        <div className="replay-speeds" role="group" aria-label={tr('replay.speed')}>
          {REPLAY_SPEEDS.map((s) => (
            <button key={s} className="btn" aria-pressed={s === speed} onClick={() => onSpeed(s)}>×{s}</button>
          ))}
        </div>
        <div className="replay-clock">
          <strong>{clock.toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</strong>
          <span className="dim small">
            {clock.toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' })} · {elapsed(t - from)} / {elapsed(span)}
          </span>
        </div>
      </div>

      <div className="replay-track">
        {markers
          .filter((m) => !hiddenKinds.has(m.kind))
          .map((m) => (
            <button
              key={m.id}
              className="replay-marker"
              style={{ left: `${((m.at - from) / span) * 100}%`, background: MARKER_COLORS[m.kind] }}
              title={`${new Date(m.at).toLocaleTimeString(i18n.language)} — ${m.label}`}
              aria-label={m.label}
              onClick={() => onSeek(m.at)}
            />
          ))}
        <input
          type="range"
          min={from}
          max={to}
          step={1000}
          value={t}
          aria-label={tr('replay.cursor')}
          onChange={(e) => onSeek(Number(e.target.value))}
        />
        {trim && (
          <>
            <span className="replay-cut" style={{ left: 0, width: `${pct(trim.from)}%` }} />
            <span className="replay-cut" style={{ left: `${pct(trim.to)}%`, right: 0 }} />
            {(['from', 'to'] as const).map((edge) => (
              <button
                key={edge}
                type="button"
                className={`replay-trim-handle ${edge}`}
                style={{ left: `${pct(trim[edge])}%` }}
                onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                onPointerMove={drag(edge)}
                onClick={() => onSeek(trim[edge])}
              >
                {tr(`replay.trim.${edge}`)}
              </button>
            ))}
          </>
        )}
      </div>

      <div className="replay-kinds">
        {REPLAY_MARKER_KINDS.map((k) => (
          <label key={k} className="check small">
            <input type="checkbox" checked={!hiddenKinds.has(k)} onChange={() => onToggleKind(k)} />
            <span className="replay-dot" style={{ background: MARKER_COLORS[k] }} /> {tr(`replay.kinds.${k}`)}
          </label>
        ))}
      </div>
    </div>
  );
}
