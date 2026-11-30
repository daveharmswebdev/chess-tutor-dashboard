/**
 * Copy this repo's engine into a second dashboard's tree (#68, kit-plan.md §10 phase 1b, K-1).
 *
 *   node --no-warnings .claude/scripts/copy-kit.ts <dest>              # copies HEAD
 *   node --no-warnings .claude/scripts/copy-kit.ts <dest> --ref <ref>
 *
 * The copy comes from `git archive`, so only committed files travel: untracked briefs, local
 * env files and anything else not in git never leak into the copy (P-6).
 *
 * What stays behind is PROJECT_OWN: chess-tutor's history and settings. In the copy those same
 * paths belong to the second project, so a re-run keeps them (and the copy's .git and
 * node_modules) and replaces everything else. Fix something here, run it again, and the two
 * repos never drift apart by hand. Same ref in, same tree out.
 *
 * <dest> must be missing, empty, or an earlier copy (it holds this script). Exit 0 on success,
 * 2 on a usage or setup error.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

/**
 * Paths that belong to one project, not to the engine. The copy never receives chess-tutor's,
 * and a re-run never touches the copy's. #71's diff check reuses this list: these (plus the
 * service name in render.yaml) are the only paths allowed to differ between the two repos.
 */
export const PROJECT_OWN = [
  "dashboard.config.json",
  "glossary.json",
  "glossary.source.json",
  "snapshots",
  ".claude/orchestration",
] as const;

/** Never deleted from <dest> on a re-run: the copy's own git history and installed packages. */
const LOCAL_ONLY = [".git", "node_modules"];

const SELF = ".claude/scripts/copy-kit.ts";

/** True when `path` (repo-relative, forward slashes) is or sits under one of `prefixes`. */
const under = (path: string, prefixes: readonly string[]) => prefixes.some((p) => path === p || path.startsWith(`${p}/`));

/** Delete everything in `dest` except the kept paths, walking only as deep as a kept path needs. */
function clear(dest: string, keep: readonly string[], rel = ""): void {
  for (const entry of readdirSync(join(dest, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${entry.name}` : entry.name;
    if (under(path, keep)) continue;
    if (entry.isDirectory() && keep.some((k) => k.startsWith(`${path}/`))) clear(dest, keep, path);
    else rmSync(join(dest, path), { recursive: true, force: true });
  }
}

export function copyKit({ repo, ref = "HEAD", dest }: { repo: string; ref?: string; dest: string }): void {
  const target = resolve(dest);
  const inside = relative(resolve(repo), target);
  if (!inside.startsWith("..") && !isAbsolute(inside)) {
    throw new Error(`copy-kit: ${dest} is inside this repo; copy to a folder outside it.`);
  }
  if (existsSync(target) && readdirSync(target).length > 0 && !existsSync(join(target, SELF))) {
    throw new Error(`copy-kit: ${dest} is not empty and isn't an earlier copy (no ${SELF}); refusing to delete anything in it.`);
  }
  const sha = execFileSync("git", ["-C", repo, "rev-parse", "--verify", `${ref}^{commit}`], { encoding: "utf8" }).trim();

  mkdirSync(target, { recursive: true });
  clear(target, [...PROJECT_OWN, ...LOCAL_ONLY]);

  const tar = execFileSync(
    "git",
    ["-C", repo, "archive", "--format=tar", sha, "--", ".", ...PROJECT_OWN.map((p) => `:(exclude)${p}`)],
    { maxBuffer: 1 << 30 },
  );
  const x = spawnSync("tar", ["-x", "-C", target], { input: tar });
  if (x.status !== 0) throw new Error(`copy-kit: tar failed: ${x.stderr.toString().trim()}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const i = args.indexOf("--ref");
  const ref = i >= 0 ? args[i + 1] : "HEAD";
  const dest = args.find((a, j) => !a.startsWith("--") && (i < 0 || j !== i + 1));
  if (!dest || (i >= 0 && !ref)) {
    console.error("usage: copy-kit.ts <dest> [--ref <ref>]");
    process.exit(2);
  }
  try {
    const repo = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
    copyKit({ repo, ref, dest });
    console.log(`copy-kit: ${ref} copied to ${resolve(dest)} (left out: ${PROJECT_OWN.join(", ")}).`);
  } catch (err) {
    console.error((err as Error).message);
    process.exit(2);
  }
}
