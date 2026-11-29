/**
 * Builds one day's snapshot (src/types.ts) from GitHub, Render, the app's health and event feed and
 * the committed glossary files. scripts/snapshot.ts is the CLI around it. Everything that varies is
 * passed in (env, clock, where the files are), and the network goes through globalThis.fetch, so the
 * tests build a whole snapshot from recorded responses without the network (P-6).
 */
import { readFile } from "node:fs/promises";
import type { DashboardConfig } from "../config.ts";
import type { Snapshot } from "../types.ts";
import { loadSnapshotDemo, planDemo } from "./demo.ts";
import { buildDigest, fetchBoard, fetchMergedPrs } from "./digest.ts";
import { fetchAppEvents } from "./events.ts";
import { gitHub, userAgent, type Env } from "./github.ts";
import { parseGlossarySource } from "./glossary-source.ts";
import { buildProgress, type Glossary } from "./progress.ts";
import { snapshotDate } from "./snapshot-date.ts";
import { fetchStatus } from "./status.ts";

export interface BuildSnapshotInput {
  /** The loaded dashboard config (src/config.ts): every project-specific value comes from here. */
  config: DashboardConfig;
  env: Env;
  now: Date;
  /** Directory holding glossary.json, glossary.source.json and snapshots/, with a trailing slash. */
  root: string;
  /** Where warnings go (a field left out, a feed unavailable). Default console.warn. */
  warn?: (message: string) => void;
}

export async function buildSnapshot(input: BuildSnapshotInput): Promise<Snapshot> {
  const { config, env, now, root } = input;
  const warn = input.warn ?? ((m: string) => console.warn(m));
  const repo = config.app.repo;
  const timezone = config.dashboard.timezone;
  const gh = gitHub(env, userAgent(config.dashboard.repo));

  // Today in the dashboard's timezone, or SNAPSHOT_DATE when the Demo workflow passes the date it took at job start (#6).
  const date = snapshotDate(env, now, timezone);

  const glossary = JSON.parse(await readFile(`${root}glossary.json`, "utf8")) as Glossary;
  // Where the glossary wording came from (#21, P-4): omitted with a warning when glossary.source.json is
  // absent or malformed; the snapshot is still written (P-2).
  const glossarySource = await readFile(`${root}glossary.source.json`, "utf8").then(
    (text) => parseGlossarySource(text),
    (e: NodeJS.ErrnoException) =>
      e.code === "ENOENT" ? parseGlossarySource(null) : { source: null, reason: `glossary.source.json could not be read (${e.code ?? "error"})` },
  );
  if (glossarySource.source === null) warn(`Warning: glossarySource omitted: ${glossarySource.reason}`);
  // The evening demo (#6): from the Demo workflow's result file, else kept from today's earlier snapshot.
  const demo = await loadSnapshotDemo({ resultFile: env.DEMO_RESULT_FILE, snapshotsDir: `${root}snapshots`, date });
  // Today's planned demo start (#29): omitted with a warning when DEMO_TIME/DEMO_TZ are bad or the time
  // doesn't exist today; the snapshot is still written (P-2).
  const plan = planDemo(date, env);
  if (plan.at === null) warn(`Warning: demoPlannedAt omitted: ${plan.reason}`);
  const [merged, board, status] = await Promise.all([fetchMergedPrs(gh, config), fetchBoard(gh, config), fetchStatus(gh, config, env)]);

  // What the app did today (#20, D-8): never absent on new snapshots; null with a plain reason when the
  // feed can't be read (P-2). The token goes only into the request header (P-6).
  const appEvents = await fetchAppEvents({ appUrl: status.appUrl, token: env.OPS_STATS_TOKEN, repo, date, timezone, glossary, now });
  if (appEvents.unavailable !== null) warn(`Warning: app events unavailable: ${appEvents.unavailable}`);

  const run =
    env.GITHUB_RUN_ID && env.GITHUB_REPOSITORY
      ? { label: `Run ${env.GITHUB_RUN_ID}`, url: `${env.GITHUB_SERVER_URL ?? "https://github.com"}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` }
      : null;

  return {
    schemaVersion: 1,
    date,
    generatedAt: now.toISOString(),
    timezone,
    run,
    repo,
    status,
    digest: buildDigest(merged, board, now, config),
    progress: buildProgress(glossary, merged, board.issues, config.board.status.done),
    demo,
    ...(plan.at === null ? {} : { demoPlannedAt: plan.at }),
    ...(glossarySource.source === null ? {} : { glossarySource: glossarySource.source }),
    appEvents,
  };
}

/** The line the CLI prints after writing the snapshot. */
export function summaryLine(out: string, snapshot: Snapshot): string {
  const { status, appEvents } = snapshot;
  return (
    `Wrote ${out}: ${snapshot.digest.shippedToday.length} shipped today, ${snapshot.progress.shipped}/${snapshot.progress.total} requirements shipped, ` +
    `health ${status.health ? (status.health.ok ? "up" : "DOWN") : "unchecked"}, deploy ${status.deploy?.status ?? status.deployUnavailable}, app events ${appEvents?.events ? `${appEvents.events.length} (${appEvents.unworded} unworded)` : "unavailable"}`
  );
}
