import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
  },
});
