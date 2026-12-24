import type { Formation } from '@bse/shared';

/** Hommes vus de dessus, front vers le haut. */
const DOTS: Record<Formation, Array<[number, number]>> = {
  line: [[4, 12], [9.3, 12], [14.7, 12], [20, 12]],
  column: [[12, 4], [12, 9.3], [12, 14.7], [12, 20]],
  wedge: [[12, 6], [7.5, 11.5], [16.5, 11.5], [3.5, 17], [20.5, 17]],
  vee: [[12, 18], [7.5, 12.5], [16.5, 12.5], [3.5, 7], [20.5, 7]],
  ell: [[4, 18], [9.3, 18], [14.7, 18], [19, 13], [19, 7.5]],
};

export const FormationIcon = ({ shape }: { shape: Formation }) => (
  <svg className="ui-icon" viewBox="0 0 24 24" width="1.15em" height="1.15em" aria-hidden>
    {DOTS[shape].map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r="2.1" fill="currentColor" stroke="none" />)}
  </svg>
);
