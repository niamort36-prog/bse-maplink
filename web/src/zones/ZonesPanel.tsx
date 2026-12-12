import { useTranslation } from 'react-i18next';
import { ZONE_SHAPES, type Zone, type ZoneShape } from '@bse/shared';
import { Icon } from '../ui/Icon';

const SHAPE_ICON: Record<ZoneShape, string> = { polygon: '⬠', rectangle: '▭', circle: '◯', line: '╱' };

/** Liste des zones de la partie et boutons de tracé (console orga). */
export function ZonesPanel({ zones, selected, readOnly, onDraw, onSelect }: { zones: Zone[]; selected: string | null; readOnly: boolean; onDraw: (s: ZoneShape | 'grid') => void; onSelect: (z: Zone) => void }) {
  const { t } = useTranslation();
  return (
    <section className="panel">
      {!readOnly && (
        <>
          <p className="hint" style={{ marginTop: 0 }}>{t('zones.newHint')}</p>
          <div className="row-actions">
            {ZONE_SHAPES.map((s) => (
              <button key={s} className="btn" onClick={() => onDraw(s)}>
                {SHAPE_ICON[s]} {t(`zones.shape.${s}`)}
              </button>
            ))}
            {/* Quadrillage (D58) : un rectangle découpé en carrés A1, B1… réservé à la console. */}
            <button className="btn" onClick={() => onDraw('grid')}>▦ {t('zones.grid')}</button>
          </div>
        </>
      )}
      {zones.length === 0 ? (
        <p className="dim">{t('zones.none')}</p>
      ) : (
        <ul className="rows">
          {zones.map((z) => (
            <li key={z.id} className="row" aria-selected={selected === z.id}>
              <button className="link-button" aria-pressed={selected === z.id} onClick={() => onSelect(z)}>
                <span className="swatch" style={{ background: z.style.color }} /> <strong>{z.name}</strong>
                <span className="dim">
                  {' · '}
                  {t(`zones.types.${z.type}`)} · {t(`zones.vis.${z.visibility.mode}`)}
                  {z.triggers.length > 0 && <> · <Icon name="bolt" size="1em" />{z.triggers.length}</>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
