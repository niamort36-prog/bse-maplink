import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./src/__tests__/global-setup.ts'],
    // Les tests partagent une base : pas de parallélisme entre fichiers.
    fileParallelism: false,
    testTimeout: 15_000,
  },
});
