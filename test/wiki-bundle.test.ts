import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseWikiBundle, wikiBody } from "../src/wiki-bundle.ts";

/** The wiki bundle contract (#74, D-9). The fixture is chess-tutor's real bundle at 8256390. */
const real = readFileSync(new URL("fixtures/wiki/bundle.json", import.meta.url), "utf8");
const changed = (change: (b: any) => void) => {
  const b = JSON.parse(real);
  change(b);
  return () => parseWikiBundle(JSON.stringify(b));
};

describe("parseWikiBundle", () => {
  it("accepts a real bundle, and one with no pages", () => {
    expect(parseWikiBundle(real).pages.map((p) => p.slug)).toEqual(["game-survival"]);
    expect(changed((b) => (b.pages = []))().pages).toEqual([]);
  });
  it.each<[string, (b: any) => void, string]>([
    ["another version", (b) => (b.schema_version = 2), "schema_version"],
    ["a short commit", (b) => (b.commit = "8256390"), "full commit sha"],
    ["no pages", (b) => delete b.pages, "no list of pages"],
    ["a slug that isn't an address", (b) => (b.pages[0].slug = "../x"), "bad slug"],
    ["a path outside the repo", (b) => (b.pages[0].path = "../x.md"), "bad path"],
    ["a repeated slug", (b) => b.pages.push(b.pages[0]), "appears twice"],
    ["an empty page", (b) => (b.pages[0].markdown = " "), "no markdown"],
    ["an unknown state", (b) => (b.pages[0].state = "great"), "unknown state"],
    ["an unknown status", (b) => (b.pages[0].status = "not-agreed"), "unknown status"],
    ["a page nobody agreed to (P-1)", (b) => (b.pages[0].affirmed = null), "has not been agreed"],
  ])("refuses %s", (_name, change, why) => {
    expect(changed(change)).toThrow(why);
  });
  it("refuses text that isn't JSON", () => {
    expect(() => parseWikiBundle("<html>")).toThrow("not valid JSON");
  });
});

describe("wikiBody", () => {
  it("is what follows the front matter", () => {
    expect(wikiBody("---\ntitle: x\n---\n# Page\n\ntext\n")).toBe("# Page\n\ntext\n");
  });
  it("is null without front matter", () => {
    expect(wikiBody("# Page\n")).toBeNull();
  });
});
