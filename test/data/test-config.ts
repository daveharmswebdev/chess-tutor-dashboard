/** Dashboard configs for the fetcher tests: the repo's own (chess-tutor) and edited copies of it. */
import { DEFAULT_CONFIG_PATH, loadConfig, type DashboardConfig } from "../../src/config.ts";

const chessTutor = loadConfig(DEFAULT_CONFIG_PATH);

/** A fresh copy of the repo's dashboard.config.json, optionally edited in place by `edit`. */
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
