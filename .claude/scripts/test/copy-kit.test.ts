import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { copyKit, PROJECT_OWN } from "../copy-kit.ts";

/** A throwaway git repo shaped like this one. Local files only, no network (P-6). */
let work: string;
let src: string;
const write = (root: string, rel: string, body: string) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), body);
};
const gitAt = (dir: string, ...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" });
const git = (...a: string[]) => gitAt(src, ...a);
const commitAt = (dir: string, msg: string) => {
  gitAt(dir, "add", "-A");
  gitAt(dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", msg);
};
const commit = (msg: string) => commitAt(src, msg);
/** Copy, then make the copy its own committed repo, as #70's new repo will be. */
const firstCopy = (dest: string) => {
  copyKit({ repo: src, dest });
  gitAt(dest, "init", "-q");
  commitAt(dest, "copy");
};
/** Every file under `root` (except .git and node_modules) with its content, sorted. */
const tree = (root: string, rel = ""): string[] =>
  readdirSync(join(root, rel)).sort().flatMap((name) => {
    const path = rel ? `${rel}/${name}` : name;
    if (path === ".git" || path === "node_modules") return [];
    return statSync(join(root, path)).isDirectory() ? tree(root, path) : [`${path}: ${readFileSync(join(root, path), "utf8")}`];
  });

afterEach(() => rmSync(work, { recursive: true, force: true }));

function setup() {
  work = mkdtempSync(join(tmpdir(), "copy-kit-"));
  src = join(work, "src-repo");
  mkdirSync(src);
  git("init", "-q");
  write(src, "src/page.ts", "engine");
  write(src, ".gitignore", ".env\nnode_modules\n");
  write(src, "test/fixtures/config/chess-tutor.json", "{}");
  write(src, ".claude/scripts/copy-kit.ts", "self");
  write(src, "dashboard.config.json", "chess-tutor config");
  write(src, "glossary.json", "chess-tutor wording");
  write(src, "glossary.source.json", "chess-tutor source");
  write(src, "snapshots/2026-11-30.json", "chess-tutor history");
  write(src, ".claude/orchestration/log.jsonl", "chess-tutor log");
  write(src, ".claude/orchestration/briefs/001.json", "brief");
  write(src, ".claude/orchestration-notes.md", "engine doc whose name only starts like an excluded path");
  commit("one");
  write(src, "untracked-brief.json", "never committed");
}

describe("copy-kit (#68, K-1, P-6)", () => {
  it("copies committed engine files only, leaving out chess-tutor's own files", () => {
    setup();
    const dest = join(work, "copy");
    copyKit({ repo: src, dest });
    expect(tree(dest)).toEqual([
      ".claude/orchestration-notes.md: engine doc whose name only starts like an excluded path",
      ".claude/scripts/copy-kit.ts: self",
      ".gitignore: .env\nnode_modules\n",
      "src/page.ts: engine",
      "test/fixtures/config/chess-tutor.json: {}",
    ]);
    for (const p of PROJECT_OWN) expect(existsSync(join(dest, p))).toBe(false);
  });

  it("re-runs to the same tree, keeping the copy's own files and dropping engine files deleted here", () => {
    setup();
    const dest = join(work, "copy");
    firstCopy(dest);
    write(dest, "dashboard.config.json", "my-team config");
    write(dest, "snapshots/2026-12-01.json", "my-team history");
    write(dest, "src/hand-edit.ts", "drift made by hand in the copy");
    commitAt(dest, "my-team settings");
    write(dest, "node_modules/x/index.js", "installed");
    write(dest, ".env", "DASHBOARD_PASSWORD=local");
    const head = gitAt(dest, "rev-parse", "HEAD");
    const first = tree(dest);

    rmSync(join(src, "src/page.ts"));
    write(src, "src/server.ts", "engine fix");
    commit("two");
    copyKit({ repo: src, dest });

    const second = tree(dest);
    expect(second).toContain("dashboard.config.json: my-team config");
    expect(second).toContain("snapshots/2026-12-01.json: my-team history");
    expect(second).toContain("src/server.ts: engine fix");
    expect(second).not.toContain("src/page.ts: engine");
    expect(second.some((l) => l.startsWith("src/hand-edit.ts"))).toBe(false);
    expect(gitAt(dest, "rev-parse", "HEAD")).toBe(head);
    expect(existsSync(join(dest, "node_modules/x/index.js"))).toBe(true);
    expect(readFileSync(join(dest, ".env"), "utf8")).toBe("DASHBOARD_PASSWORD=local");

    commitAt(dest, "engine update");
    copyKit({ repo: src, dest });
    expect(tree(dest)).toEqual(second);
    expect(first).not.toEqual(second);
  });

  it("copies an older ref when asked", () => {
    setup();
    write(src, "src/page.ts", "engine v2");
    commit("two");
    const dest = join(work, "copy");
    copyKit({ repo: src, ref: "HEAD~1", dest });
    expect(readFileSync(join(dest, "src/page.ts"), "utf8")).toBe("engine");
  });

  it("refuses a folder that isn't empty and isn't an earlier copy, and a folder inside the repo", () => {
    setup();
    const dest = join(work, "someone-else");
    write(dest, "precious.txt", "keep me");
    expect(() => copyKit({ repo: src, dest })).toThrow(/isn't an earlier copy/);
    expect(readFileSync(join(dest, "precious.txt"), "utf8")).toBe("keep me");
    expect(() => copyKit({ repo: src, dest: join(src, "nested") })).toThrow(/inside it/);
    expect(() => copyKit({ repo: src, dest: src })).toThrow(/inside it/);
  });

  it("refuses the repo reached through a symlink, a different letter case, or a '..name' folder", () => {
    setup();
    write(src, "uncommitted.ts", "work in progress");
    const link = join(work, "link");
    symlinkSync(src, link);
    expect(() => copyKit({ repo: src, dest: link })).toThrow(/inside it/);
    expect(() => copyKit({ repo: src, dest: join(link, "sub") })).toThrow(/inside it/);
    expect(() => copyKit({ repo: src, dest: join(src, "..name") })).toThrow(/inside it/);
    const upper = join(work, "SRC-REPO");
    if (existsSync(upper)) expect(() => copyKit({ repo: src, dest: upper })).toThrow(/inside it/); // case-insensitive disks only
    expect(readFileSync(join(src, "uncommitted.ts"), "utf8")).toBe("work in progress");
  });

  it("refuses an earlier copy with uncommitted changes, or one that isn't its own git repo", () => {
    setup();
    const dest = join(work, "copy");
    copyKit({ repo: src, dest });
    expect(() => copyKit({ repo: src, dest })).toThrow(/not its own git repo/);
    gitAt(dest, "init", "-q");
    commitAt(dest, "copy");
    write(dest, "src/page.ts", "uncommitted edit");
    expect(() => copyKit({ repo: src, dest })).toThrow(/uncommitted changes/);
    expect(readFileSync(join(dest, "src/page.ts"), "utf8")).toBe("uncommitted edit");
  });
});

describe("copy-kit --config (#69, K-1, K-5)", () => {
  const real = readFileSync(new URL("../../../test/fixtures/config/my-team-is-better.json", import.meta.url), "utf8");

  it("writes the committed config as the copy's dashboard.config.json, schema pointed at the copy", () => {
    setup();
    write(src, "configs/pilot.json", real);
    commit("pilot config");
    const dest = join(work, "copy");
    copyKit({ repo: src, dest, config: "configs/pilot.json" });
    const written = JSON.parse(readFileSync(join(dest, "dashboard.config.json"), "utf8"));
    expect(written.$schema).toBe("./dashboard.config.schema.json");
    expect({ ...written, $schema: undefined }).toEqual({ ...JSON.parse(real), $schema: undefined });
  });

  it("refuses a config that fails validation or isn't committed, before touching the copy", () => {
    setup();
    write(src, "configs/broken.json", JSON.stringify({ ...JSON.parse(real), board: { owner: "x" } }));
    commit("broken config");
    write(src, "configs/uncommitted.json", real);
    const dest = join(work, "copy");
    expect(() => copyKit({ repo: src, dest, config: "configs/broken.json" })).toThrow(/board/);
    expect(existsSync(dest)).toBe(false);
    expect(() => copyKit({ repo: src, dest, config: "configs/uncommitted.json" })).toThrow(/not committed/);
    expect(existsSync(dest)).toBe(false);
  });
});
