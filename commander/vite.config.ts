import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url)).replaceAll('\\', '/');
const web = here('../web/src');

/** Modules de MapLink qui entraînent Capacitor ou la session joueur : un petit équivalent prend leur place. */
const STUBS: Record<string, string> = {
  [`${web}/platform/native.ts`]: here('./ui/stubs/native.ts'),
  [`${web}/objects/photos.ts`]: here('./ui/stubs/photos.ts'),
  [`${web}/flags/useFlags.ts`]: here('./ui/stubs/useFlags.ts'),
};
const FORBIDDEN = /@capacitor|@capgo|state\/(playerSession|session)\.ts|api\/client\.ts|src\/sw\.ts|virtual:pwa/;

/** Garde le style et les couches de `web/` partagés, sans rien de l'app joueur : le build échoue si un import en ramène. */
function mapLinkModules(): Plugin {
  return {
    name: 'maplink-modules',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || !/^(\.|@web\/)/.test(source)) return null;
      const found = await this.resolve(source, importer, { ...options, skipSelf: true });
      return (found && STUBS[found.id.replaceAll('\\', '/')]) ?? found;
    },
    load(id) {
      if (FORBIDDEN.test(id.replaceAll('\\', '/'))) this.error(`${id} vient de l'app joueur : à remplacer dans STUBS (vite.config.ts).`);
      return null;
    },
  };
}

const port = process.env.COMMANDER_PORT ?? '4100';

export default defineConfig({
  root: here('./ui'),
  plugins: [mapLinkModules(), react()],
  resolve: { alias: { '@web': web }, dedupe: ['react', 'react-dom', 'maplibre-gl', 'zustand'] },
  build: { outDir: here('./dist/ui'), emptyOutDir: true, chunkSizeWarningLimit: 2000 },
  server: { host: '127.0.0.1', port: 4101, proxy: { '/api': `http://127.0.0.1:${port}`, '/icons': `http://127.0.0.1:${port}` } },
  test: { root: here('.') , testTimeout: 30_000 },
} as Parameters<typeof defineConfig>[0]);
