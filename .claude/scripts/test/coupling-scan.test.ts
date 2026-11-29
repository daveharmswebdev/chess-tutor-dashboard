import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scan } from "../coupling-scan.ts";

let root: string;
const write = (rel: string, body: string) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), body);
};
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("coupling-scan (#45, K-1)", () => {
  it("counts names and conventions in code, and skips whole-line and trailing comments", () => {
    root = mkdtempSync(join(tmpdir(), "scan-"));
    write("src/a.ts", [
      'const repo = "daveharmswebdev/chess-tutor";', // two names on one line
      "// chess-tutor in a comment line",
      " * chess-tutor in a doc comment",
      'const col = "Needs you"; // chess-tutor in a trailing comment',
      'const url = "https://example.com//x"; ',
    ].join("\n"));
    const hits = scan(root);
    expect(hits.map((h) => `${h.rule}@${h.line}`).sort()).toEqual(["chess-tutor@1", "column: Needs you@4", "daveharmswebdev@1"]);
  });

  it("reports Render as a vendor, separately from names", () => {
    root = mkdtempSync(join(tmpdir(), "scan-"));
    write("src/b.ts", 'fetch("https://api.render.com/v1/services");');
    expect(scan(root).map((h) => h.kind)).toEqual(["vendor"]);
  });

  it("finds issue numbers in page text but not HTML entities, and only in src/page.ts", () => {
    root = mkdtempSync(join(tmpdir(), "scan-"));
    write("src/page.ts", ['const q = "&#39;";', "const t = `(see #61)`;", "const u = `${issue(59)}`;"].join("\n"));
    write("src/other.ts", "const t = `(see #61)`;");
    expect(scan(root).map((h) => `${h.file}:${h.line}`)).toEqual(["src/page.ts:2", "src/page.ts:3"]);
  });

  it("skips tests, fixtures, snapshots and the config itself", () => {
    root = mkdtempSync(join(tmpdir(), "scan-"));
    write("src/test/x.ts", 'const a = "chess-tutor";');
    write("src/fixtures/y.json", '{ "repo": "chess-tutor" }');
    write("scripts/dashboard.config.json", '{ "repo": "chess-tutor" }');
    expect(scan(root)).toEqual([]);
  });
});
