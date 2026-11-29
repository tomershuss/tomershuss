import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `vite build`               -> static site in dist/ (relative base: deploy anywhere)
// `vite build --mode single` -> one self-contained dist-single/index.html (worker inlined)
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), ...(mode === 'single' ? [viteSingleFile()] : [])],
  define: { __SINGLE_FILE__: JSON.stringify(mode === 'single') },
  worker: { format: 'es' as const },
  build: {
    outDir: mode === 'single' ? 'dist-single' : 'dist',
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
  },
  server: { host: '127.0.0.1', port: 5173 },
  test: {
    include: ['tests/**/*.test.ts', 'scratch/**/*.test.ts'],
    environment: 'node',
    testTimeout: 600_000,
  },
}));
