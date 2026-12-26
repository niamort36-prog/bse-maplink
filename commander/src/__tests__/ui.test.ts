import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import { mergeCamps } from '../../ui/merge';
import { DEFAULT_SETTINGS } from '../profile';
import type { CampView } from '../protocol';
import { CENTER, state, zone } from './helpers';

describe('web app', () => {
  it('partage la carte de MapLink sans rien de l\'app joueur', async () => {
    const out = await build({ configFile: fileURLToPath(new URL('../../vite.config.ts', import.meta.url)), logLevel: 'error', build: { write: false, minify: false } });
    const chunks = [out].flat().flatMap((o) => ('output' in o ? o.output : []));
    const modules = chunks.flatMap((c) => (c.type === 'chunk' ? c.moduleIds : [])).map((m) => m.replaceAll('\\', '/'));
    expect(modules.some((m) => m.endsWith('web/src/map/TacticalMap.tsx'))).toBe(true);
    expect(modules.filter((m) => /@capacitor|playerSession|api\/client|web\/src\/(sw|platform)/.test(m))).toEqual([]);
  });

  it('ne dessine qu\'une fois ce que les deux camps voient', () => {
    const camp = (side: 'A' | 'B'): CampView => ({ side, link: 'online', error: null, clockSkew: 0, state: state({ zones: [zone(1, 'objective', CENTER)] }), limits: { source: null, areas: [] }, summary: '', places: [], positions: [], settings: DEFAULT_SETTINGS, journal: [], proposals: [], alerts: [], notes: [], chronicle: { facts: [], summary: '', until: 0 }, plan: null, silence: null, held: false, discord: { active: false, channel: null }, thinking: false });
    const merged = mergeCamps([camp('A'), camp('B')]);
    expect(merged.zones).toHaveLength(1);
    expect(merged.snapshot!.members).toHaveLength(2);
    expect(mergeCamps([]).snapshot).toBeNull();
  });
});
