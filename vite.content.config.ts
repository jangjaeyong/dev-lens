import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

const fromRoot = (relativePath: string) =>
  fileURLToPath(new URL(relativePath, import.meta.url));

/**
 * Separate Vite build for the MV3 Content Script.
 * Content scripts declared in manifest.json or injected via chrome.scripting.executeScript
 * run as classic scripts (not ES modules), so we bundle them as a self-contained IIFE
 * with zero external chunk imports.
 */
export default defineConfig({
  publicDir: false,
  resolve: {
    alias: {
      '@shared': fromRoot('./src/shared'),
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
      entry: fromRoot('./src/content/index.ts'),
      name: 'DevLensContent',
      formats: ['iife'],
      fileName: () => 'content.js',
    },
    rollupOptions: {
      output: {
        extend: true,
      },
    },
  },
});
