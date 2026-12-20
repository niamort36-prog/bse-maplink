import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { IOS_PLUGINS } from '../../capacitor.config';

describe('plugins de l’app iPhone (D107)', () => {
  it('embarque tous les plugins natifs du projet sauf le module de mise à jour', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { dependencies: Record<string, string> };
    const natifs = Object.keys(pkg.dependencies).filter(
      (n) => (n.startsWith('@capacitor/') || n.startsWith('@capacitor-community/') || n.startsWith('@capgo/')) && !['@capacitor/core', '@capacitor/android', '@capacitor/ios'].includes(n),
    );
    expect([...IOS_PLUGINS].sort()).toEqual(natifs.filter((n) => n !== '@capgo/capacitor-updater').sort());
    expect(IOS_PLUGINS).not.toContain('@capgo/capacitor-updater');
  });
});
