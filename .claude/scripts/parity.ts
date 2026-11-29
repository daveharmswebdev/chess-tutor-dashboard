/**
 * Parity check for phase 1 of the client-dashboard kit (#45, K-2): does every committed snapshot
 * still render the same HTML as it did at a base commit?
 *
 *   node --no-warnings .claude/scripts/parity.ts                 # base = merge-base of HEAD and origin/main
 *   node --no-warnings .claude/scripts/parity.ts --base <ref>
 *   node --no-warnings .claude/scripts/parity.ts --base <ref> --now 2026-11-29T15:00:00Z
 *
 * How: checks the base out into a temporary worktree (sharing this repo's node_modules), then
 * renders the working tree's snapshots/ through each tree's own server with the same fixed clock
 * and a fetch stub (render-all.ts). Same snapshots, same clock, so only the code differs.
 * The clock defaults to one hour after the newest snapshot's generatedAt.
 *
 * Exit 0 when every page is byte-identical, 1 with a diff of the first differences otherwise,
 * 2 on a usage or setup error. Reads snapshots/ only; never writes to it (P-5). No network (P-6).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const repo = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).trim();

let base = flag("--base");
if (!base) {
  try {
    base = git("merge-base", "HEAD", "origin/main");
  } catch {
    console.error("parity: could not find the merge-base with origin/main; pass --base <ref>.");
    process.exit(2);
  }
}
const baseSha = git("rev-parse", "--verify", `${base}^{commit}`);

const snapshotsDir = join(repo, "snapshots");
const snapFiles = readdirSync(snapshotsDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
if (snapFiles.length === 0) {
  console.error("parity: no snapshots to render.");
  process.exit(2);
}
let now = flag("--now");
if (!now) {
  const newest = JSON.parse(readFileSync(join(snapshotsDir, snapFiles[snapFiles.length - 1]), "utf8")) as { generatedAt: string };
  now = new Date(Date.parse(newest.generatedAt) + 3_600_000).toISOString();
}

const work = mkdtempSync(join(tmpdir(), "parity-"));
const baseTree = join(work, "base");
const renderAll = resolve(repo, ".claude/scripts/render-all.ts");
let exitCode = 0;
try {
  git("worktree", "add", "--detach", "--quiet", baseTree, baseSha);
  if (existsSync(join(repo, "node_modules"))) symlinkSync(join(repo, "node_modules"), join(baseTree, "node_modules"), "dir");

  const render = (tree: string, out: string) => {
    const r = spawnSync(process.execPath, ["--no-warnings", renderAll, tree, snapshotsDir, out, now], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`rendering failed in ${tree === repo ? "the working tree" : `base ${baseSha.slice(0, 7)}`}:\n${r.stderr || r.stdout}`);
  };
  render(baseTree, join(work, "out-base"));
  render(repo, join(work, "out-head"));

  const names = readdirSync(join(work, "out-base")).sort();
  const differing = names.filter((n) => readFileSync(join(work, "out-base", n), "utf8") !== readFileSync(join(work, "out-head", n), "utf8"));
  console.log(`parity: base ${baseSha.slice(0, 7)} vs working tree · ${names.length} pages · clock ${now}`);
  if (differing.length === 0) {
    console.log("parity: PASS, every page is byte-identical.");
  } else {
    exitCode = 1;
    console.log(`parity: FAIL, ${differing.length} of ${names.length} pages differ: ${differing.map((n) => n.replace(/\.html$/, "")).join(", ")}`);
    for (const n of differing.slice(0, 3)) {
      const d = spawnSync("diff", ["-u", "--label", `base/${n}`, "--label", `head/${n}`, join(work, "out-base", n), join(work, "out-head", n)], { encoding: "utf8" });
      console.log(d.stdout.split("\n").slice(0, 60).join("\n"));
    }
    if (differing.length > 3) console.log(`… and ${differing.length - 3} more pages.`);
  }
} catch (err) {
  console.error(`parity: ${err instanceof Error ? err.message : String(err)}`);
  exitCode = 2;
} finally {
  try {
    git("worktree", "remove", "--force", baseTree);
  } catch {
    /* already gone */
  }
  rmSync(work, { recursive: true, force: true });
}
process.exit(exitCode);
