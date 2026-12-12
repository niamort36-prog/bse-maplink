import { useEffect, useState } from 'react';
import type * as maplibregl from 'maplibre-gl';
import { formatBearing } from '../objects/geometry';
import { useSettings } from '../state/settings';

const R = 120;

/**
 * Boussole superposée au centre de la carte (§4.7) : rose graduée en degrés
 * (extérieur) et en millièmes OTAN 6400 (intérieur, en centaines). Elle
 * tourne avec la carte : son nord reste le nord vrai. L'index du haut donne
 * l'azimut de l'écran vers le haut.
 */
export function Compass({ map }: { map: maplibregl.Map | null }) {
  const angleUnit = useSettings((s) => s.angleUnit);
  const [bearing, setBearing] = useState(() => map?.getBearing() ?? 0);
  useEffect(() => {
    if (!map) return;
    const on = () => setBearing(map.getBearing());
    on();
    map.on('rotate', on);
    return () => {
      map.off('rotate', on);
    };
  }, [map]);
  const up = ((bearing % 360) + 360) % 360;

  const ticks = [];
  for (let d = 0; d < 360; d += 5) {
    const major = d % 30 === 0;
    const len = major ? 14 : d % 10 === 0 ? 9 : 5;
    ticks.push(<line key={`d${d}`} x1={0} y1={-R} x2={0} y2={-R + len} transform={`rotate(${d})`} strokeWidth={major ? 2 : 1} />);
    if (major) {
      const label = d === 0 ? 'N' : d === 90 ? 'E' : d === 180 ? 'S' : d === 270 ? 'W' : String(d);
      ticks.push(
        <text key={`l${d}`} x={0} y={-R + 27} transform={`rotate(${d})`} className={d % 90 === 0 ? 'compass-cardinal' : undefined}>
          {label}
        </text>,
      );
    }
  }
  for (let m = 0; m < 6400; m += 400) {
    const deg = (m * 360) / 6400;
    ticks.push(<line key={`m${m}`} x1={0} y1={-R + 40} x2={0} y2={-R + 46} transform={`rotate(${deg})`} className="compass-mil" />);
    if (m % 800 === 0) {
      ticks.push(
        <text key={`ml${m}`} x={0} y={-R + 57} transform={`rotate(${deg})`} className="compass-mil-text">
          {String(m / 100).padStart(2, '0')}
        </text>,
      );
    }
  }

  return (
    <div className="compass" aria-hidden>
      <svg viewBox={`${-R - 4} ${-R - 4} ${2 * R + 8} ${2 * R + 8}`}>
        <g transform={`rotate(${-bearing})`}>
          <circle r={R - 31} className="compass-band" />
          <circle r={R} className="compass-ring" />
          <circle r={R - 40} className="compass-ring compass-ring-inner" />
          {ticks}
        </g>
        <line x1={-10} y1={0} x2={10} y2={0} className="compass-cross" />
        <line x1={0} y1={-10} x2={0} y2={10} className="compass-cross" />
        <path d={`M0 ${-R - 2} l-7 -0 l7 14 l7 -14 z`} className="compass-index" />
      </svg>
      <div className="compass-readout data">
        {formatBearing(up, angleUnit)}
      </div>
    </div>
  );
}
