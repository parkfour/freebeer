import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    globalSetup: ["./tests/globalSetup.ts"],
    setupFiles: ["./tests/setup.ts"],
    hookTimeout: 30000,
    testTimeout: 20000,
    fileParallelism: false,
    // Explicit: without this, compiled test files under dist/ (present
    // whenever `npm run build` has run in this tree, e.g. in CI right
    // before `npm test`) get picked up alongside the source .ts tests,
    // silently running every test twice and colliding on any fixture
    // that isn't randomized (e.g. hardcoded tap numbers).
    exclude: ["**/node_modules/**", "**/dist/**"],
  },
});
