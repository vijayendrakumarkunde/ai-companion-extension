import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

async function buildExtension() {
  // 1. Build UI pages (popup.html + dashboard.html) and copy public/ assets (manifest.json, icons)
  await build({
    configFile: resolve(rootDir, 'vite.config.ts'),
  });

  // 2. Build MV3 Background Service Worker as a standalone ES module
  await build({
    configFile: false,
    root: rootDir,
    publicDir: false,
    resolve: {
      alias: {
        '@': resolve(rootDir, 'src'),
      },
    },
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      sourcemap: false,
      lib: {
        entry: resolve(rootDir, 'src/background/index.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 3. Build Content Script as a self-contained IIFE for strict MV3 compatibility
  await build({
    configFile: false,
    root: rootDir,
    publicDir: false,
    resolve: {
      alias: {
        '@': resolve(rootDir, 'src'),
      },
    },
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      sourcemap: false,
      lib: {
        entry: resolve(rootDir, 'src/content/index.ts'),
        name: 'AICompanionContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });
}

buildExtension().catch((error) => {
  console.error('[AI Companion Build Failed]', error);
  process.exit(1);
});
