import { cp } from 'node:fs/promises';

import { defineConfig } from 'tsup';

export default defineConfig({
  // `main` is the server; `seed` is the demo-data CLI of `npm run seed`,
  // built too so the end-to-end tests can seed a throwaway directory.
  entry: { main: 'src/main.ts', seed: 'src/cli/seed.ts' },
  format: ['esm'],
  platform: 'node',
  target: 'esnext',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  splitting: false,
  shims: true,
  // Third-party packages stay external and load from node_modules at runtime. Bundling them
  // would trip on CommonJS packages that call require() with a computed path.
  skipNodeModulesBundle: true,
  // Workspace packages are TypeScript sources, so they must be compiled into the bundle.
  noExternal: [/^@ros\//],
  // The SQL migrations live in @ros/db, which is bundled into main.js and stops existing as a
  // folder. Copy them next to the bundle, where the server looks for them at startup. The
  // receipt font of @ros/escpos rides the same rule (M2-11): the bundle inlines the module, so
  // the font must sit beside main.js or the print worker cannot register it.
  onSuccess: async () => {
    await cp('../../packages/db/migrations', 'dist/migrations', {
      recursive: true,
    });
    await cp('../../packages/escpos/src/fonts', 'dist/fonts', {
      recursive: true,
    });
  },
});
