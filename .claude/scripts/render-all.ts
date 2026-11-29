/**
 * Renders every snapshot as the client would see it, through one tree's own server (#45, K-2).
 * Used by parity.ts, once for the base commit's worktree and once for the working tree, with the
 * same snapshots, the same fixed clock and a fetch stub, so only the code differs.
 *
 *   node --no-warnings .claude/scripts/render-all.ts <treeRoot> <snapshotsDir> <outDir> <nowIso>
 *
 * Writes <outDir>/<date>.html for each GET /?date=<date> and <outDir>/latest.html for GET /, each
 * starting with a line "HTTP <status>". No network: the stub answers every fetch with 404 (P-6).
 */
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [root, snapshotsDir, outDir, nowIso] = process.argv.slice(2);
if (!root || !snapshotsDir || !outDir || !nowIso || Number.isNaN(Date.parse(nowIso))) {
  console.error("usage: render-all.ts <treeRoot> <snapshotsDir> <outDir> <nowIso>");
  process.exit(2);
}

const { buildApp } = (await import(pathToFileURL(join(root, "src/server.ts")).href)) as {
  buildApp: (opts: Record<string, unknown>) => Promise<{ inject(o: { method: string; url: string }): Promise<{ statusCode: number; body: string }>; close(): Promise<void> }>;
};

const app = await buildApp({
  password: undefined,
  snapshotsDir,
  root,
  logger: false,
  now: () => new Date(nowIso),
  fetch: async () => new Response(null, { status: 404 }),
});

mkdirSync(outDir, { recursive: true });
const dates = readdirSync(snapshotsDir)
  .map((f) => /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f)?.[1])
  .filter((d): d is string => d !== undefined)
  .sort();

const pages: Array<[string, string]> = [["latest", "/"], ...dates.map((d): [string, string] => [d, `/?date=${d}`])];
for (const [name, url] of pages) {
  const res = await app.inject({ method: "GET", url });
  writeFileSync(join(outDir, `${name}.html`), `HTTP ${res.statusCode}\n${res.body}`);
}
await app.close();
console.log(`rendered ${pages.length} pages from ${root}`);
