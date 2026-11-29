/**
 * Builds today's snapshot from GitHub and Render and writes snapshots/YYYY-MM-DD.json.
 * Runs in the GitHub Action; also runs locally with `pnpm snapshot` (uses your gh login).
 */
import { writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.ts";
import { buildSnapshot, summaryLine } from "../src/fetch/build-snapshot.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

const snapshot = await buildSnapshot({ config: loadConfig(), env: process.env, now: new Date(), root });

await mkdir(`${root}snapshots`, { recursive: true });
const out = `${root}snapshots/${snapshot.date}.json`;
await writeFile(out, JSON.stringify(snapshot, null, 2) + "\n");
console.log(summaryLine(out, snapshot));
