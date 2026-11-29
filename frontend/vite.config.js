import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

import appManifest from './vite-app-manifest.js'

// The dev server proxies /api to Django, so the app always talks to a relative
// /api path and never needs to know which port the backend is on.
export default defineConfig({
  plugins: [react(), appManifest()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_PROXY_TARGET || 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.js'],
    globals: true,
    // Only src/. Without this, vitest walks node_modules looking for specs.
    include: ['src/**/*.test.{js,jsx}'],
    restoreMocks: true,
    // The portal test types a national ID, a phone number and a code key by key;
    // with every file's jsdom starting at once it ran past the 5s default.
    testTimeout: 15000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,jsx}'],
      exclude: ['src/test/**', 'src/main.jsx'],
    },
  },
})
