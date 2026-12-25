import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RushRules, Zone } from '@bse/shared';

type FrontSettings = Pick<RushRules, 'frontZoneId' | 'frontFill'>;

/** Ligne de front libre ou rattachée à une zone, avec le remplissage de chaque camp (D143) : Ruée et drapeaux. */
export function FrontZoneFields({ value, zones, disabled, onChange }: { value: FrontSettings; zones: readonly Zone[]; disabled: boolean; onChange: (v: FrontSettings) => void }) {
  const { t } = useTranslation();
  const [fill, setFill] = useState(value.frontFill);
  useEffect(() => setFill(value.frontFill), [value.frontFill]);
  const save = () => fill !== value.frontFill && onChange({ frontZoneId: value.frontZoneId, frontFill: fill });
  // Les téléphones calculent la ligne : ils doivent recevoir la zone.
  const usable = zones.filter((z) => z.shape !== 'line' && z.type !== 'grid' && z.visibility.mode === 'all');
  const zone = usable.find((z) => z.id === value.frontZoneId);
  return (
    <>
      <label className="field">
        <span>{t('front.zone')}</span>
        <select value={zone?.id ?? ''} disabled={disabled} onChange={(e) => onChange({ frontZoneId: e.target.value || null, frontFill: value.frontFill })}>
          <option value="">{t('front.free')}</option>
          {usable.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
        </select>
      </label>
      {zone && (
        <label className="field">
          <span>{t('front.fill', { n: Math.round(fill * 100) })}</span>
          <input type="range" min={0} max={0.8} step={0.05} value={fill} disabled={disabled} onChange={(e) => setFill(Number(e.target.value))} onPointerUp={save} onKeyUp={save} onBlur={save} />
        </label>
      )}
      <p className="hint">{t(zone ? 'front.zoneHint' : usable.length ? 'front.freeHint' : 'front.noZone')}</p>
    </>
  );
}
