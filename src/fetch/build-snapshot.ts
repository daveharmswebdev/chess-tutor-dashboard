/**
 * Builds one day's snapshot (src/types.ts) from GitHub, Render, the app's health and event feed and
 * the committed glossary files. scripts/snapshot.ts is the CLI around it. Everything that varies is
 * passed in (env, clock, where the files are), and the network goes through globalThis.fetch, so the
 * tests build a whole snapshot from recorded responses without the network (P-6).
 */
import { readFile } from "node:fs/promises";
import type { DashboardConfig } from "../config.ts";
import type { AppEvents, Snapshot, Uptime, Usage } from "../types.ts";
import { loadSnapshotDemo, planDemo } from "./demo.ts";
import { buildDigest, fetchBoard, fetchMergedPrs } from "./digest.ts";
import { fetchAppEvents } from "./events.ts";
import { gitHub, userAgent, type Env, type GitHubOptions } from "./github.ts";
import { parseGlossarySource } from "./glossary-source.ts";
import { buildProgress, type Glossary } from "./progress.ts";
import { snapshotDate } from "./snapshot-date.ts";
import { fetchStatus } from "./status.ts";
import { fetchUptime } from "./uptime.ts";
import { fetchUsage, usagePricesUrl } from "./usage.ts";

export interface BuildSnapshotInput {
  /** The loaded dashboard config (src/config.ts): every project-specific value comes from here. */
  config: DashboardConfig;
  env: Env;
  now: Date;
  /** Directory holding glossary.json, glossary.source.json and snapshots/, with a trailing slash. */
  root: string;
  /** Where warnings go (a field left out, a feed unavailable). Default console.warn. */
  warn?: (message: string) => void;
  /** Sleep, clock (and optionally warn) for the GitHub client's retries (#60); tests pass a no-op sleep. Retry warnings go to `warn` above unless this overrides it. */
  gitHubOptions?: GitHubOptions;
}

export async function buildSnapshot(input: BuildSnapshotInput): Promise<Snapshot> {
  const { config, env, now, root } = input;
  const warn = input.warn ?? ((m: string) => console.warn(m));
  const repo = config.app.repo;
  const timezone = config.dashboard.timezone;
  const gh = gitHub(env, userAgent(config.dashboard.repo), { warn, ...input.gitHubOptions });

  // Today in the dashboard's timezone, or SNAPSHOT_DATE when the Demo workflow passes the date it took at job start (#6).
  const date = snapshotDate(env, now, timezone);

  // Optional modules (#49, K-2): a module that is off reads nothing and leaves its fields out, so the
  // page shows no section for it. glossary.json is read only when progress or events needs it.
  const modules = config.modules;
  let glossary: Glossary | null = null;
  if (modules.progress || modules.events) {
    try {
      glossary = JSON.parse(await readFile(`${root}glossary.json`, "utf8")) as Glossary;
    } catch (err) {
      // Progress can't be built without its wording: fail loudly, as before. Events alone degrade (P-2).
      if (modules.progress) throw err;
    }
  }
  // Where the glossary wording came from (#21, P-4): omitted with a warning when glossary.source.json is
  // absent or malformed; the snapshot is still written (P-2).
  const glossarySource = modules.progress
    ? await readFile(`${root}glossary.source.json`, "utf8").then(
        (text) => parseGlossarySource(text),
        (e: NodeJS.ErrnoException) =>
          e.code === "ENOENT" ? parseGlossarySource(null) : { source: null, reason: `glossary.source.json could not be read (${e.code ?? "error"})` },
      )
    : null;
  if (glossarySource !== null && glossarySource.source === null) warn(`Warning: glossarySource omitted: ${glossarySource.reason}`);
  // The evening demo (#6): from the Demo workflow's result file, else kept from today's earlier snapshot.
  const demo = modules.demo ? await loadSnapshotDemo({ resultFile: env.DEMO_RESULT_FILE, snapshotsDir: `${root}snapshots`, date }) : undefined;
  // Today's planned demo start (#29): omitted with a warning when DEMO_TIME/DEMO_TZ are bad or the time
  // doesn't exist today; the snapshot is still written (P-2).
  const plan = modules.demo ? planDemo(date, env) : null;
  if (plan !== null && plan.at === null) warn(`Warning: demoPlannedAt omitted: ${plan.reason}`);
  // The app's uptime over the last 7 days (fewer until config.uptime.since is 7 days before `date`, #66)
  // from the external monitor (#2, D-1, O-3): stats null with a
  // plain reason when it can't be read (P-2). Only when the module is on; otherwise status has no
  // uptime key (K-2). The key goes only into the request header (P-6).
  const uptimeRead: Promise<Uptime | undefined> = modules.uptime === true ? fetchUptime({ uptime: config.uptime, key: env.UPTIME_API_KEY, now, date, timezone }) : Promise.resolve(undefined);
  const [merged, board, fetchedStatus, uptime] = await Promise.all([fetchMergedPrs(gh, config), fetchBoard(gh, config), fetchStatus(gh, config, env), uptimeRead]);
  if (uptime !== undefined && uptime.unavailable !== null) warn(`Warning: uptime unavailable: ${uptime.unavailable}`);
  const status = uptime === undefined ? fetchedStatus : { ...fetchedStatus, uptime };

  // What the app did today (#20, D-8): null with a plain reason when the feed can't be read (P-2). The
  // token goes only into the request header (P-6).
  let appEvents: AppEvents | undefined;
  if (modules.events) {
    const unavailable = (reason: string): AppEvents => ({ checkedAt: new Date().toISOString(), events: null, unavailable: reason, unworded: 0 });
    // The schema requires config.events whenever the module is on; checked again here so nothing is guessed.
    const path = config.events?.path;
    if (glossary === null) appEvents = unavailable(NO_EVENT_WORDING);
    else if (path === undefined) appEvents = unavailable("The address of the app's event feed has not been set.");
    else appEvents = await fetchAppEvents({ appUrl: status.appUrl, path, token: env.OPS_STATS_TOKEN, repo, date, timezone, glossary, now });
    if (appEvents.unavailable !== null) warn(`Warning: app events unavailable: ${appEvents.unavailable}`);
  }

  // The app's usage and AI cost for the UTC day before the snapshot's date (#7, D-7): stats null with a plain reason when they
  // can't be read (P-2). Only when the module is on; otherwise the snapshot has no usage key (K-2).
  let usage: Usage | undefined;
  if (modules.usage === true) {
    // The schema requires config.usage whenever the module is on; checked again here so nothing is guessed.
    const path = config.usage?.path;
    usage =
      path === undefined
        ? { checkedAt: now.toISOString(), stats: null, unavailable: "The address of the app's usage numbers is not set in the dashboard config.", pricesUrl: usagePricesUrl(config) }
        : await fetchUsage({ appUrl: status.appUrl, path, token: env.OPS_STATS_TOKEN, pricesUrl: usagePricesUrl(config), date, now });
    if (usage.unavailable !== null) warn(`Warning: usage unavailable: ${usage.unavailable}`);
  }

  const run =
    env.GITHUB_RUN_ID && env.GITHUB_REPOSITORY
      ? { label: `Run ${env.GITHUB_RUN_ID}`, url: `${env.GITHUB_SERVER_URL ?? "https://github.com"}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` }
      : null;

  const progressRule = config.requirements.issueLine === undefined ? "every-issue-done" : "every-building-issue-done";

  return {
    schemaVersion: 1,
    date,
    generatedAt: now.toISOString(),
    timezone,
    run,
    repo,
    status,
    digest: buildDigest(merged, board, now, config),
    ...(modules.progress && glossary !== null ? { progress: buildProgress(glossary, merged, board.issues, config.board.status.done, progressRule) } : {}),
    ...(demo === undefined ? {} : { demo }),
    ...(plan === null || plan.at === null ? {} : { demoPlannedAt: plan.at }),
    ...(glossarySource === null || glossarySource.source === null ? {} : { glossarySource: glossarySource.source }),
    ...(appEvents === undefined ? {} : { appEvents }),
    ...(usage === undefined ? {} : { usage }),
  };
}

const NO_EVENT_WORDING = "The wording for the app's events could not be read.";

/** The line the CLI prints after writing the snapshot. */
export function summaryLine(out: string, snapshot: Snapshot): string {
  const { status, progress, appEvents, usage } = snapshot;
  const { uptime } = status;
  const progressPart = progress ? `${progress.shipped}/${progress.total} requirements shipped` : "progress off";
  const eventsPart = appEvents === undefined ? "off" : appEvents.events ? `${appEvents.events.length} (${appEvents.unworded} unworded)` : "unavailable";
  const spend = usage?.stats ? (usage.stats.player.claude.spendUsd + usage.stats.demo.claude.spendUsd).toFixed(2) : null;
  const usagePart = usage === undefined ? "off" : usage.stats && spend !== null ? "$" + `${spend} AI (${usage.stats.date})` : "unavailable";
  const uptimePart = uptime === undefined ? "off" : uptime.stats ? `${uptime.stats.ratio}% (${uptime.days} d)` : "unavailable";
  return (
    `Wrote ${out}: ${snapshot.digest.shippedToday.length} shipped today, ${progressPart}, ` +
    `health ${status.health ? (status.health.ok ? "up" : "DOWN") : "unchecked"}, deploy ${status.deploy?.status ?? status.deployUnavailable}, app events ${eventsPart}, usage ${usagePart}, uptime ${uptimePart}`
  );
}
