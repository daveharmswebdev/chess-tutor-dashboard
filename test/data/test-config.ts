/** Dashboard configs for the fetcher tests: chess-tutor's (test/fixtures/config/chess-tutor.json, via DASHBOARD_CONFIG in vitest.config.ts) and edited copies of it. */
import { loadConfig, type DashboardConfig } from "../../src/config.ts";

const chessTutor = loadConfig();

/** A fresh copy of chess-tutor's config, optionally edited in place by `edit`. */
export function testConfig(edit?: (config: DashboardConfig) => void): DashboardConfig {
  const config = structuredClone(chessTutor);
  edit?.(config);
  return config;
}

/** The repo's config pointed at the o/r test repo and board o/5 the small fixtures use. */
export const smallConfig = (edit?: (config: DashboardConfig) => void) =>
  testConfig((c) => {
    c.app.repo = "o/r";
    c.board.owner = "o";
    c.board.number = 5;
    edit?.(c);
  });
