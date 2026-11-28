/**
 * Builds today's snapshot from GitHub and Render and writes snapshots/YYYY-MM-DD.json.
 * Runs in the GitHub Action; also runs locally with `pnpm snapshot` (uses your gh login).
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadSnapshotDemo, planDemo } from "../src/fetch/demo.ts";
import { parseGlossarySource } from "../src/fetch/glossary-source.ts";
import { fetchAppEvents } from "../src/fetch/events.ts";
import { buildDigest, fetchBoard, fetchMergedPrs } from "../src/fetch/digest.ts";
import { buildProgress, type Glossary } from "../src/fetch/progress.ts";
import { snapshotDate } from "../src/fetch/snapshot-date.ts";
import { fetchStatus } from "../src/fetch/status.ts";
import type { Snapshot } from "../src/types.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const repo = process.env.TARGET_REPO ?? "daveharmswebdev/chess-tutor";
const owner = repo.split("/")[0]!;
const projectNumber = Number(process.env.PROJECT_NUMBER ?? 5);
const timezone = process.env.DASHBOARD_TZ ?? "America/Chicago";

const now = new Date();
// Today in DASHBOARD_TZ, or SNAPSHOT_DATE when the Demo workflow passes the date it took at job start (#6).
const date = snapshotDate(process.env, now, timezone);

const glossary = JSON.parse(await readFile(`${root}glossary.json`, "utf8")) as Glossary;
// Where the glossary wording came from (#21, P-4): omitted with a warning when glossary.source.json is
// absent or malformed; the snapshot is still written (P-2).
const glossarySource = await readFile(`${root}glossary.source.json`, "utf8").then(
  (text) => parseGlossarySource(text),
  (e: NodeJS.ErrnoException) =>
    e.code === "ENOENT" ? parseGlossarySource(null) : { source: null, reason: `glossary.source.json could not be read (${e.code ?? "error"})` },
);
if (glossarySource.source === null) console.warn(`Warning: glossarySource omitted: ${glossarySource.reason}`);
// The evening demo (#6): from the Demo workflow's result file, else kept from today's earlier snapshot.
const demo = await loadSnapshotDemo({ resultFile: process.env.DEMO_RESULT_FILE, snapshotsDir: `${root}snapshots`, date });
// Today's planned demo start (#29): omitted with a warning when DEMO_TIME/DEMO_TZ are bad or the time
// doesn't exist today; the snapshot is still written (P-2).
const plan = planDemo(date, process.env);
if (plan.at === null) console.warn(`Warning: demoPlannedAt omitted: ${plan.reason}`);
const [merged, board, status] = await Promise.all([fetchMergedPrs(repo), fetchBoard(repo, owner, projectNumber), fetchStatus(repo)]);

// What the app did today (#20, D-8): never absent on new snapshots; null with a plain reason when the
// feed can't be read (P-2). The token goes only into the request header (P-6).
const appEvents = await fetchAppEvents({ appUrl: status.appUrl, token: process.env.OPS_STATS_TOKEN, repo, date, timezone, glossary, now });
if (appEvents.unavailable !== null) console.warn(`Warning: app events unavailable: ${appEvents.unavailable}`);

const run =
  process.env.GITHUB_RUN_ID && process.env.GITHUB_REPOSITORY
    ? { label: `Run ${process.env.GITHUB_RUN_ID}`, url: `${process.env.GITHUB_SERVER_URL ?? "https://github.com"}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` }
    : null;

const snapshot: Snapshot = {
  schemaVersion: 1,
  date,
  generatedAt: now.toISOString(),
  timezone,
  run,
  repo,
  status,
  digest: buildDigest(merged, board, now),
  progress: buildProgress(glossary, merged, board.issues),
  demo,
  ...(plan.at === null ? {} : { demoPlannedAt: plan.at }),
  ...(glossarySource.source === null ? {} : { glossarySource: glossarySource.source }),
  appEvents,
};

await mkdir(`${root}snapshots`, { recursive: true });
const out = `${root}snapshots/${date}.json`;
await writeFile(out, JSON.stringify(snapshot, null, 2) + "\n");
console.log(
  `Wrote ${out}: ${snapshot.digest.shippedToday.length} shipped today, ${snapshot.progress.shipped}/${snapshot.progress.total} requirements shipped, ` +
    `health ${status.health ? (status.health.ok ? "up" : "DOWN") : "unchecked"}, deploy ${status.deploy?.status ?? status.deployUnavailable}, app events ${appEvents.events ? `${appEvents.events.length} (${appEvents.unworded} unworded)` : "unavailable"}`,
);
