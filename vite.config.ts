import { fileURLToPath, URL } from 'node:url';
import { build, defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import contentConfig from './vite.content.config';

const fromRoot = (relativePath: string) =>
  fileURLToPath(new URL(relativePath, import.meta.url));

function contentScript(): Plugin {
  return {
    name: 'devlens-content-script',
    apply: 'build',
    async buildStart() {
      const extension = this;
      // Build the classic script in memory. Only the outer build owns dist/.
      await build({
        ...contentConfig,
        configFile: false,
        logLevel: 'warn',
        build: { ...contentConfig.build, write: false },
        plugins: [{
          name: 'devlens-emit-content-script',
          buildEnd() {
            for (const file of this.getWatchFiles()) {
              extension.addWatchFile(file);
            }
          },
          generateBundle(_options, bundle) {
            for (const file of Object.values(bundle)) {
              extension.emitFile({
                type: 'asset',
                fileName: file.fileName,
                source: file.type === 'chunk' ? file.code : file.source,
              });
            }
          },
        }],
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), contentScript()],
  resolve: {
    alias: {
      '@shared': fromRoot('./src/shared'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: {
        sidepanel: fromRoot('./sidepanel.html'),
        offscreen: fromRoot('./offscreen.html'),
        background: fromRoot('./src/background/index.ts'),
      },
      output: {
        manualChunks: { react: ['react', 'react-dom/client'] },
        entryFileNames: (chunkInfo) => {
          if (chunkInfo.name === 'background') {
            return 'background.js';
          }
          return 'assets/[name]-[hash].js';
        },
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
