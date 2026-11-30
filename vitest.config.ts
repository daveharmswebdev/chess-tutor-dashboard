import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts", ".claude/hooks/test/**/*.test.ts", ".claude/scripts/test/**/*.test.ts"],
    // Tests never touch the network: fetchers are tested against recorded fixtures and stubbed fetch (P-6).
    unstubGlobals: true,
    // Tests read chess-tutor's settings from a fixture, not the root dashboard.config.json, so they
    // pass unchanged in a copy of this repo that carries another project's config (#68, K-1).
    env: { DASHBOARD_CONFIG: fileURLToPath(new URL("test/fixtures/config/chess-tutor.json", import.meta.url)) },
  },
});
