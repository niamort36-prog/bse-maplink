import ms from 'milsymbol';
import { AFFILIATION_COLORS, roleSidc } from '@bse/shared';
import { iconUrl } from '../icons/catalog';

/**
 * Décor de l'accueil (D129), sur ordinateur et tablette : quelques symboles alliés et hostiles qui
 * se déplacent sur la photo et un drone en orbite. Rien de réel ; tout est animé en CSS (theme.css).
 */
const UNITS = [
  { role: 'rifleman', side: 'friend' },
  { role: 'recon', side: 'hostile' },
  { role: 'medic', side: 'friend' },
  { role: 'rifleman', side: 'hostile' },
  { role: 'leader', side: 'friend' },
  { role: 'sniper', side: 'hostile' },
] as const;

const SYMBOLS = UNITS.map(({ role, side }) =>
  new ms.Symbol(roleSidc(role, side), { size: 26, fillColor: AFFILIATION_COLORS[side], outlineWidth: 2, outlineColor: 'rgba(10,15,15,0.85)' }).toDataURL(),
);

/** Nouveau départ et nouvelle direction, dans la case du symbole (3 × 2) : ils ne se recouvrent pas. */
function place(el: HTMLElement, i: number) {
  const heading = Math.random() * 2 * Math.PI;
  const set = (name: string, value: string) => el.style.setProperty(name, value);
  set('left', `${18 + (i % 3) * 25 + Math.random() * 12}%`);
  set('top', `${20 + Math.floor(i / 3) * 34 + Math.random() * 16}%`);
  set('--dx', `${Math.cos(heading) * 90}px`);
  set('--dy', `${Math.sin(heading) * 60}px`);
}

export function HomeScene() {
  return (
    <>
      {SYMBOLS.map((src, i) => (
        <img
          key={i}
          className="home-unit"
          src={src}
          alt=""
          ref={(el) => { if (el && !el.style.left) place(el, i); }}
          // Invisible à cet instant : il repart d'ailleurs.
          onAnimationIteration={(e) => place(e.currentTarget, i)}
          style={{ animationDuration: `${18 + i * 2.3}s`, animationDelay: `${i * 2.6}s` }}
        />
      ))}
      <div className="home-orbit"><img src={iconUrl('UAV.png')} alt="" /></div>
    </>
  );
}
