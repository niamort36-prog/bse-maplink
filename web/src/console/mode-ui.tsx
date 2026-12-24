import { useRef, type DragEvent, type ReactNode } from 'react';
import { Icon, type IconName } from '../ui/Icon';

/** Réglages des modes de jeu (D119) : pièces communes aux quatre éditeurs de la console. */

/** Case titrée d'une colonne de réglages. */
export function ModePanel({ icon, title, action, children }: { icon: IconName; title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel stack">
      <h2><Icon name={icon} /> {title}{action}</h2>
      {children}
    </section>
  );
}

/** Choix exclusif en boutons ; une couleur affiche la pastille de l'équipe. */
export function Choice<T extends string>({ label, value, options, disabled, onChange }: {
  label: string;
  value: T | null;
  options: ReadonlyArray<{ value: T; text: string; color?: string }>;
  disabled: boolean;
  onChange: (v: T) => void;
}) {
  return (
    <div>
      <span className="field-title">{label}</span>
      <div className="choice-row" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className="btn choice" disabled={disabled} onClick={() => value !== o.value && onChange(o.value)}>
            {o.color && <span className="swatch" style={{ background: o.color }} />}{o.text}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Liste avec l'élément `from` replacé en position `to`. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** Réordonner à la souris : on tire le numéro d'une ligne sur une autre (au doigt, les flèches ▲ ▼). */
export function useReorder<T>(list: readonly T[], disabled: boolean, onChange: (next: T[]) => void) {
  const from = useRef<number | null>(null);
  return {
    handle: (i: number) => ({
      draggable: !disabled,
      onDragStart: (e: DragEvent) => {
        from.current = i;
        e.dataTransfer.setData('text/plain', String(i)); // Firefox ne tire rien sans donnée
      },
      onDragEnd: () => { from.current = null; },
    }),
    target: (i: number) => ({
      onDragOver: (e: DragEvent) => { if (from.current !== null) e.preventDefault(); },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        if (from.current !== null && from.current !== i) onChange(moveItem(list, from.current, i));
        from.current = null;
      },
    }),
  };
}
