import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
const git = (...a: string[]) => execFileSync("git", ["-C", src, ...a], { encoding: "utf8" });
const commit = (msg: string) => {
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", msg);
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
      "src/page.ts: engine",
      "test/fixtures/config/chess-tutor.json: {}",
    ]);
    for (const p of PROJECT_OWN) expect(existsSync(join(dest, p))).toBe(false);
  });

  it("re-runs to the same tree, keeping the copy's own files and dropping engine files deleted here", () => {
    setup();
    const dest = join(work, "copy");
    copyKit({ repo: src, dest });
    write(dest, "dashboard.config.json", "my-team config");
    write(dest, "snapshots/2026-12-01.json", "my-team history");
    write(dest, ".git/HEAD", "the copy's own git");
    write(dest, "node_modules/x/index.js", "installed");
    write(dest, "src/hand-edit.ts", "drift made by hand in the copy");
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
    expect(readFileSync(join(dest, ".git/HEAD"), "utf8")).toBe("the copy's own git");
    expect(existsSync(join(dest, "node_modules/x/index.js"))).toBe(true);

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
    expect(() => copyKit({ repo: src, dest: join(src, "nested") })).toThrow(/inside this repo/);
    expect(() => copyKit({ repo: src, dest: src })).toThrow(/inside this repo/);
  });
});
