import { useState } from 'react';
import { BASEMAP_IDS, type BasemapId } from '@bse/shared';
import { useSettings } from '@web/state/settings';
import type { CampView, Side } from '../src/protocol';

const BASEMAP_LABEL: Record<BasemapId, string> = { 'ign-plan': 'Plan IGN', 'ign-ortho': 'Photo aérienne', 'ign-relief': 'Relief', osm: 'OSM (secours)' };

export function BasemapSelect() {
  const basemap = useSettings((s) => s.basemap);
  const setSettings = useSettings((s) => s.set);
  return (
    <label className="field-inline">
      Fond
      <select value={basemap} onChange={(e) => setSettings({ basemap: e.target.value as BasemapId })}>
        {BASEMAP_IDS.map((id) => <option key={id} value={id}>{BASEMAP_LABEL[id]}</option>)}
      </select>
    </label>
  );
}

const HIDDEN_KEY = 'bse.commander.hidden';
const readHidden = (): Side[] => {
  try {
    return JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as Side[];
  } catch {
    return [];
  }
};

/** Camps masqués par l'orga qui joue lui-même : valable sur toutes les cartes, et gardé d'une ouverture à l'autre. */
export function useHiddenCamps(): [Side[], (side: Side) => void] {
  const [hidden, setHidden] = useState<Side[]>(readHidden);
  return [
    hidden,
    (side) => {
      const next = hidden.includes(side) ? hidden.filter((s) => s !== side) : [...hidden, side];
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
      setHidden(next);
    },
  ];
}

export const campName = (c: CampView) => c.state?.profile.team?.name ?? `Commandant ${c.side}`;
