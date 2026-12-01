import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // changeOrigin: false keeps the browser's own Host header, which the
    // backend's same-origin check (backend/src/lib/sameOrigin.ts) compares
    // against Origin. Vite's string shorthand rewrites it to the target.
    proxy: {
      '/api': { target: 'http://localhost:4000', changeOrigin: false },
      '/socket.io': {
        target: 'http://localhost:4000',
        ws: true,
        changeOrigin: false,
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // The vitest default (5000ms) is razor-thin for a test that fills
    // several fields and goes through the privileged step-up modal
    // (PricingRulesModal, TapSetupModal, ManagerSettingsModal, ...) —
    // each real userEvent.type() keystroke is its own act()-wrapped
    // render, and CI has measured roughly 10x slower per-test than
    // local dev (a 31-file suite: ~15s locally, ~170s in CI). Matches
    // backend/vitest.config.ts's testTimeout for the same reason.
    testTimeout: 20000,
  },
})
