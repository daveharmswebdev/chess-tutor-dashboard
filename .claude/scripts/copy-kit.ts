/**
 * Copy this repo's engine into a second dashboard's tree (#68, kit-plan.md §10 phase 1b, K-1).
 *
 *   node --no-warnings .claude/scripts/copy-kit.ts <dest>              # copies HEAD
 *   node --no-warnings .claude/scripts/copy-kit.ts <dest> --ref <ref>
 *   node --no-warnings .claude/scripts/copy-kit.ts <dest> --config test/fixtures/config/my-team-is-better.json
 *
 * --config writes that file (read from the same ref, so it too must be committed) as the copy's
 * dashboard.config.json, after checking it with src/config.ts (#69). Its $schema is pointed at
 * the copy's own schema. Without --config, a re-run keeps whatever config the copy has.
 *
 * The copy comes from `git archive`, so only committed files travel: untracked briefs, local
 * env files and anything else not in git never leak into the copy (P-6).
 *
 * What stays behind is PROJECT_OWN: chess-tutor's history and settings. In the copy those same
 * paths belong to the second project, so a re-run keeps them (and the copy's .git and
 * node_modules) and replaces everything else. Fix something here, run it again, and the two
 * repos never drift apart by hand. Same ref in, same tree out.
 *
 * <dest> must be missing, empty, or an earlier copy: it holds this script, is its own git repo,
 * and has no uncommitted changes (git status is clean), so nothing the re-run replaces is lost.
 * Gitignored local files in the copy (.env, .claude/settings.local.json, CLAUDE.local.md) are
 * kept. A dest that is this repo or inside it, reached by any path (a symlink, other letter
 * case), is refused. After the first copy, run `git init` and commit before `pnpm test`: the hook
 * tests read HEAD. Exit 0 on success, 2 on a usage or setup error.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { parseConfig } from "../../src/config.ts";

/**
 * Paths that belong to one project, not to the engine. The copy never receives chess-tutor's,
 * and a re-run never touches the copy's. #71's diff check reuses this list: these (plus the
 * service name in render.yaml) are the only paths allowed to differ between the two repos.
 */
export const PROJECT_OWN = [
  "dashboard.config.json",
  "glossary.json",
  "glossary.source.json",
  "wiki-bundle.json",
  "wiki.source.json",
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

/**
 * True when `path`, or any folder above it, is the same folder as `repo` on disk. Compares device
 * and inode, so a symlink, a different letter case or a "..name" folder can't slip past.
 */
function insideRepo(repo: string, path: string): boolean {
  const r = statSync(repo);
  let cur = resolve(path);
  while (!existsSync(cur)) cur = dirname(cur);
  cur = realpathSync(cur);
  for (;;) {
    const s = statSync(cur);
    if (s.dev === r.dev && s.ino === r.ino) return true;
    const up = dirname(cur);
    if (up === cur) return false;
    cur = up;
  }
}

const gitIn = (dir: string, ...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

/** The checks before an earlier copy is overwritten; returns its gitignored paths, which are kept. */
function checkEarlierCopy(target: string, dest: string): string[] {
  if (!existsSync(join(target, SELF))) {
    throw new Error(`copy-kit: ${dest} is not empty and isn't an earlier copy (no ${SELF}); refusing to delete anything in it.`);
  }
  let top = "";
  try {
    top = realpathSync(gitIn(target, "rev-parse", "--show-toplevel").trim());
  } catch {
    // not a git repo
  }
  if (top !== realpathSync(target)) {
    throw new Error(`copy-kit: ${dest} is an earlier copy but not its own git repo; run git init and commit it first, so a re-run can't lose anything.`);
  }
  if (gitIn(target, "status", "--porcelain").trim() !== "") {
    throw new Error(`copy-kit: ${dest} has uncommitted changes; commit or discard them first, so the re-run can't lose them.`);
  }
  return gitIn(target, "ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z")
    .split("\0")
    .filter(Boolean)
    .map((p) => p.replace(/\/$/, ""));
}

export function copyKit({ repo, ref = "HEAD", dest, config }: { repo: string; ref?: string; dest: string; config?: string }): void {
  const target = resolve(dest);
  if (insideRepo(repo, target)) {
    throw new Error(`copy-kit: ${dest} is this repo or inside it; copy to a folder outside it.`);
  }
  const ignored = existsSync(target) && readdirSync(target).length > 0 ? checkEarlierCopy(target, dest) : [];
  const sha = execFileSync("git", ["-C", repo, "rev-parse", "--verify", `${ref}^{commit}`], { encoding: "utf8" }).trim();
  let configText: string | undefined;
  if (config !== undefined) {
    // Checked before anything in dest is touched: a broken config stops the copy (K-5).
    let raw: string;
    try {
      raw = gitIn(repo, "show", `${sha}:${config.replace(/^\.\//, "")}`);
    } catch {
      throw new Error(`copy-kit: ${config} is not committed at ${ref}; the config must be committed so the copy can be made again.`);
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if ("$schema" in parsed) parsed.$schema = "./dashboard.config.schema.json";
    configText = `${JSON.stringify(parsed, null, 2)}\n`;
    parseConfig(configText, config);
  }

  mkdirSync(target, { recursive: true });
  clear(target, [...PROJECT_OWN, ...LOCAL_ONLY, ...ignored]);

  const tar = execFileSync(
    "git",
    ["-C", repo, "archive", "--format=tar", sha, "--", ".", ...PROJECT_OWN.map((p) => `:(exclude)${p}`)],
    { maxBuffer: 1 << 30 },
  );
  const x = spawnSync("tar", ["-x", "-C", target], { input: tar });
  if (x.status !== 0) throw new Error(`copy-kit: tar failed: ${x.stderr.toString().trim()}`);
  if (configText !== undefined) writeFileSync(join(target, "dashboard.config.json"), configText);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  let dest: string | undefined;
  let ref = "HEAD";
  let config: string | undefined;
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { ref: { type: "string" }, config: { type: "string" } } });
    if (positionals.length !== 1) throw new Error();
    [dest] = positionals;
    ref = values.ref ?? "HEAD";
    config = values.config;
  } catch {
    console.error("usage: copy-kit.ts <dest> [--ref <ref>] [--config <committed config path>]");
    process.exit(2);
  }
  try {
    const repo = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
    copyKit({ repo, ref, dest: dest!, config });
    console.log(`copy-kit: ${ref} copied to ${resolve(dest)} (left out: ${PROJECT_OWN.join(", ")}).`);
  } catch (err) {
    console.error((err as Error).message);
    process.exit(2);
  }
}
