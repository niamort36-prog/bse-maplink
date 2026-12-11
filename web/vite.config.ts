import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// VITE_BASE vaut "/<dépôt>/" sur GitHub Pages, "/" ailleurs.
const base = process.env.VITE_BASE ?? '/';

export default defineConfig({
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icons/*.png'],
      manifest: {
        name: 'BSE MapLink',
        short_name: 'MapLink',
        description: 'Carte tactique partagée en temps réel — Bravo Sierra Events',
        lang: 'fr',
        theme_color: '#0A0F0F',
        background_color: '#0A0F0F',
        display: 'standalone',
        orientation: 'any',
        start_url: base,
        scope: base,
        icons: [
          { src: 'app-icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
          { src: 'app-icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        navigateFallback: `${base}index.html`,
        // L'API et le temps réel ne passent jamais par le cache.
        navigateFallbackDenylist: [/^\/api\//, /^\/realtime/],
      },
    }),
  ],
  server: { port: 5173, host: true },
  // MapLibre pèse ~800 ko : il est chargé à la demande avec la carte.
  build: { chunkSizeWarningLimit: 1200 },
});
