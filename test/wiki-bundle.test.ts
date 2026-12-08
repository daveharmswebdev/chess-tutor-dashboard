import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseWikiBundle, wikiBody } from "../src/wiki-bundle.ts";

/** The wiki bundle contract (#74, D-9). The fixture is chess-tutor's real bundle at 8256390. */
const real = readFileSync(new URL("fixtures/wiki/bundle.json", import.meta.url), "utf8");
/** The same at fc97f13, the first with guides. */
const guided = readFileSync(new URL("fixtures/wiki/bundle-guides.json", import.meta.url), "utf8");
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
  it("accepts a real bundle with guides (#78)", () => {
    const b = parseWikiBundle(guided);
    expect(b.guides?.map((g) => g.slug)).toEqual(["what-is-chess-tutor", "how-to-play", "your-tutor", "sparring-bot", "questions-and-problems", "chess-words"]);
    expect(b.topics?.map((t) => t.title)).toEqual(["Getting started", "Playing", "Help"]);
  });
  it.each<[string, (b: any) => void, string]>([
    ["guides that aren't a list", (b) => (b.guides = {}), "guides are not a list"],
    ["topics that aren't a list", (b) => (b.topics = null), "topics are not a list"],
    ["guides without topics", (b) => delete b.topics, "unknown topic"],
    ["a guide in an unknown topic", (b) => (b.guides[0].topic = "other"), "unknown topic"],
    ["a topic without a title", (b) => delete b.topics[0].title, "no id or title"],
    ["a repeated topic", (b) => b.topics.push(b.topics[0]), "appears twice"],
    ["a guide with a promise's slug", (b) => (b.guides[0].slug = b.pages[0].slug), "appears twice"],
    ["a guide with a bad path", (b) => (b.guides[0].path = "../x.md"), "bad path"],
    ["a guide with an unknown status", (b) => (b.guides[0].status = "x"), "unknown status"],
    ["a guide nobody agreed to (P-1)", (b) => (b.guides[0].affirmed = null), "has not been agreed"],
  ])("refuses %s", (_name, change, why) => {
    const b = JSON.parse(guided);
    change(b);
    expect(() => parseWikiBundle(JSON.stringify(b))).toThrow(why);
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
