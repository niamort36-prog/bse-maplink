import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { gameReport, MVP_POINTS, type ReplayMeta, type TrackPoint } from '@bse/shared';
import { formatDistance } from '../objects/geometry';
import { useSettings } from '../state/settings';
import { describeEntry } from '../zones/JournalPanel';
import { Icon, perkIcon } from '../ui/Icon';

const hm = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
};

/**
 * Bilan de fin de partie (D85) : distance parcourue, objectifs, perks, MVP.
 * Calculé ici depuis le replay ; les positions de toute la partie doivent être chargées.
 */
export function ReportPanel({
  meta,
  tracks,
  version,
  complete,
  colors,
  nameOf,
  teamNameOf,
  onSeek,
}: {
  meta: ReplayMeta;
  tracks: ReadonlyMap<string, readonly TrackPoint[]>;
  version: number;
  /** Toutes les tranches de positions sont arrivées. */
  complete: boolean;
  colors: ReadonlyMap<string, string>;
  nameOf: (membershipId: string) => string;
  teamNameOf: (teamId: string) => string;
  onSeek: (t: number) => void;
}) {
  const { t: tr, i18n } = useTranslation();
  const unit = useSettings((s) => s.distanceUnit);
  const report = useMemo(
    () => gameReport({ from: meta.from, to: meta.to, members: meta.members, events: meta.events, perks: meta.perks, tracks }),
    // `version` : de nouvelles positions sont arrivées dans `tracks`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [meta, tracks, version],
  );
  const dist = (m: number) => formatDistance(m, unit);
  const hms = (iso: string) => new Date(iso).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' });
  const swatch = (teamId: string | null) => <span className="swatch" style={{ background: (teamId && colors.get(teamId)) || '#888' }} />;

  return (
    <div className="panel stack report-panel">
      {!complete && <p className="dim small">{tr('report.loading')}</p>}
      <p className="small">
        {tr('report.duration')} : <strong className="data">{hm(report.durationMs)}</strong>
      </p>
      {report.mvp && (
        <div className="report-mvp">
          <span className="dim small">{tr('report.mvp')}</span>
          <strong>
            {swatch(report.mvp.teamId)} {nameOf(report.mvp.membershipId)}
          </strong>
          <span className="data small">{tr('report.points', { count: report.mvp.points })}</span>
        </div>
      )}

      <h4>{tr('report.teams')}</h4>
      <table className="report-table">
        <thead>
          <tr>
            <th />
            <th>{tr('report.distance')}</th>
            <th>{tr('report.captures')}</th>
            <th>{tr('report.objectives')}</th>
            <th>{tr('report.perks')}</th>
            <th>{tr('report.hits')}</th>
          </tr>
        </thead>
        <tbody>
          {report.teams.map((x) => (
            <tr key={x.teamId}>
              <td>{swatch(x.teamId)} {teamNameOf(x.teamId)}</td>
              <td className="data">{dist(x.distanceM)}</td>
              <td className="data">{x.captures}</td>
              <td className="data">{x.objectives}</td>
              <td className="data">{x.perks}</td>
              <td className="data">{x.hits}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {report.timeline.length > 0 && (
        <>
          <h4>{tr('report.timeline')}</h4>
          <ul className="rows">
            {report.timeline.map((e) => (
              <li key={e.id} className="row">
                <button className="link-button" onClick={() => onSeek(Date.parse(e.occurredAt))}>
                  <span className="data dim">{hms(e.occurredAt)}</span> {describeEntry(e, nameOf, tr, teamNameOf)}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {report.perks.length > 0 && (
        <>
          <h4>{tr('report.perksUsed')}</h4>
          <ul className="rows">
            {report.perks.map((u) => (
              <li key={`${u.teamId}:${u.perkId}`} className="row small">
                {swatch(u.teamId)} <Icon name={perkIcon(u.perkId)} /> {tr(`perks.ids.${u.perkId}`)} × <span className="data">{u.count}</span>
                {u.neutralized > 0 && <span className="dim"> · {tr('report.neutralized', { count: u.neutralized })}</span>}
              </li>
            ))}
          </ul>
        </>
      )}

      <h4>{tr('report.players')}</h4>
      <table className="report-table">
        <thead>
          <tr>
            <th />
            <th>{tr('report.distance')}</th>
            <th>{tr('report.captures')}</th>
            <th>{tr('report.objectives')}</th>
            <th>{tr('report.perks')}</th>
            <th>{tr('report.hits')}</th>
            <th>{tr('report.pts')}</th>
          </tr>
        </thead>
        <tbody>
          {report.players.map((p) => (
            <tr key={p.membershipId}>
              <td>{swatch(p.teamId)} {nameOf(p.membershipId)}</td>
              <td className="data">{dist(p.distanceM)}</td>
              <td className="data">{p.captures}</td>
              <td className="data">{p.objectives}</td>
              <td className="data">{p.perks}</td>
              <td className="data">{p.hits}</td>
              <td className="data">{p.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint">{tr('report.mvpRule', MVP_POINTS)}</p>
    </div>
  );
}
