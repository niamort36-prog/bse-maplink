import { RELIEF_COLORS } from './basemaps';
import { useReliefRange } from './reliefLayer';

/** Altitudes aux deux bouts de la palette du relief en couleur (D167). */
export function ReliefLegend() {
  const range = useReliefRange((s) => s.range);
  if (!range) return null;
  return (
    <span className="relief-legend data">
      {range[0]} m <i style={{ background: `linear-gradient(to right, ${RELIEF_COLORS.join(', ')})` }} /> {range[1]} m
    </span>
  );
}
