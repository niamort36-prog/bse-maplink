import { useEffect, useState, type CSSProperties } from 'react';
import ms from 'milsymbol';
import { AFFILIATION_COLORS, roleSidc } from '@bse/shared';
import { iconUrl } from '../icons/catalog';

/**
 * Décor de l'accueil (D129), sur ordinateur et tablette : de temps en temps, un symbole allié ou hostile
 * apparaît sur la photo, avance un peu et s'efface ; un drone passe en orbite. Rien de réel.
 */
const SYMBOLS = (['friend', 'hostile'] as const).flatMap((side) =>
  ['rifleman', 'recon', 'medic', 'sniper'].map((role) =>
    new ms.Symbol(roleSidc(role, side), { size: 26, fillColor: AFFILIATION_COLORS[side], outlineWidth: 2, outlineColor: 'rgba(10,15,15,0.85)' }).toDataURL(),
  ),
);
const MAX_UNITS = 3;
/** La photo est découpée en 3 × 2 cases, une par symbole : ils ne se recouvrent pas. */
const CELLS = [0, 1, 2, 3, 4, 5];

type Unit = { id: number; cell: number; src: string; style: CSSProperties };

const between = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]!;

function spawn(units: Unit[]): Unit[] {
  if (units.length >= MAX_UNITS) return units;
  const cell = pick(CELLS.filter((c) => !units.some((u) => u.cell === c)));
  const heading = between(0, 2 * Math.PI);
  const style = {
    left: `${18 + (cell % 3) * 25 + between(0, 12)}%`,
    top: `${20 + Math.floor(cell / 3) * 34 + between(0, 16)}%`,
    animationDuration: `${between(11, 20)}s`,
    '--dx': `${Math.cos(heading) * 90}px`,
    '--dy': `${Math.sin(heading) * 60}px`,
  } as CSSProperties;
  return [...units, { id: Math.random(), cell, src: pick(SYMBOLS.filter((s) => !units.some((u) => u.src === s))), style }];
}

export function HomeScene() {
  const [units, setUnits] = useState<Unit[]>([]);
  useEffect(() => {
    // Un seul à la fois, à intervalle irrégulier : jamais deux arrivées ensemble.
    let timer = setTimeout(function next() {
      setUnits(spawn);
      timer = setTimeout(next, between(5_000, 16_000));
    }, 2_500);
    return () => clearTimeout(timer);
  }, []);
  return (
    <>
      {units.map((u) => (
        <img key={u.id} className="home-unit" src={u.src} alt="" style={u.style} onAnimationEnd={() => setUnits((list) => list.filter((x) => x.id !== u.id))} />
      ))}
      <div className="home-orbit"><img src={iconUrl('UAV.png')} alt="" /></div>
    </>
  );
}
