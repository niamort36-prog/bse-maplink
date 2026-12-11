import ms from 'milsymbol';
import { AFFILIATION_COLORS, sidcFor, UNIT_SYMBOL_ENTITY, type UnitSymbol } from '@bse/shared';

const cache = new Map<string, string>();

/** Symbole APP-6D d'une unité amie, en data URL (écran ORBAT). */
export function unitIconUrl(symbol: string, kind: string, color?: string | null): string {
  const key = `${symbol}|${kind}|${color ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const entity = UNIT_SYMBOL_ENTITY[symbol as UnitSymbol] ?? UNIT_SYMBOL_ENTITY.infantry;
  const sidc = sidcFor({ affiliation: 'friend', entity, echelon: kind });
  const url = new ms.Symbol(sidc, { size: 18, fillColor: color ?? AFFILIATION_COLORS.friend, outlineWidth: 1, outlineColor: '#0A0F0F' }).toDataURL();
  cache.set(key, url);
  return url;
}
