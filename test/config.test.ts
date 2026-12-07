import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ConfigError, DEFAULT_CONFIG_PATH, handlingStatuses, loadConfig, parseConfig, requirementPattern, type DashboardConfig } from "../src/config.ts";

/** The config contract (#46, K-1, K-5). Files only; no network (P-6). */
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const chess = () => JSON.parse(read("fixtures/config/chess-tutor.json")) as DashboardConfig;
const withChange = (change: (c: Record<string, any>) => void) => {
  const c = chess() as unknown as Record<string, any>;
  change(c);
  return JSON.stringify(c);
};

describe("this repo's own dashboard.config.json", () => {
  // The tests read chess-tutor's settings from test/fixtures/config/chess-tutor.json (#68), so the
  // root config is checked here: it must pass validation in this repo and in any copy of it.
  const root = existsSync(DEFAULT_CONFIG_PATH) ? loadConfig(DEFAULT_CONFIG_PATH) : undefined;
  it.skipIf(!existsSync(DEFAULT_CONFIG_PATH))("passes validation", () => {
    expect(root).toBeDefined();
  });
  // In this repo the root config is chess-tutor's, so it must match the fixture the value checks
  // below run against: a wrong edit to either fails here. A copy carries its own config (#68).
  it.skipIf(root?.dashboard.repo !== chess().dashboard.repo)("is chess-tutor's here, and matches the fixture the tests read", () => {
    expect(root).toEqual(chess());
  });
  it.skipIf(!existsSync(DEFAULT_CONFIG_PATH))("is what loadConfig reads when DASHBOARD_CONFIG is unset (the server and snapshot path)", () => {
    const before = process.env.DASHBOARD_CONFIG;
    delete process.env.DASHBOARD_CONFIG;
    try {
      expect(loadConfig()).toEqual(root);
    } finally {
      process.env.DASHBOARD_CONFIG = before;
    }
  });
});

describe("dashboard.config.json (chess-tutor)", () => {
  it("is valid and carries today's hardcoded values", () => {
    const c = loadConfig();
    expect(c.app.repo).toBe("daveharmswebdev/chess-tutor");
    expect(c.board).toMatchObject({ owner: "daveharmswebdev", number: 5, fromClientLabel: "from-you", epicKind: "Epic" });
    expect(c.board.status).toEqual({ needsYou: "Needs you", inProgress: "In Progress", inReview: "In Review", upNext: "Todo", done: "Done" });
    expect(c.app.health).toEqual({ path: "/api/health", reportsCommit: true });
    expect(c.app.render?.service).toBe("chess-tutor");
    expect(c.dashboard).toMatchObject({ repo: "daveharmswebdev/chess-tutor-dashboard", timezone: "America/Chicago", mergeEvent: "chess-tutor-merged" });
    expect(c.modules).toEqual({ progress: true, demo: true, events: true, usage: true, uptime: true, wiki: true });
    expect(c.usage).toEqual({ path: "/ops/daily-stats", pricing: "config/models.json" });
    expect(c.uptime).toEqual({ provider: "uptimerobot", monitorId: 804856909, statusPage: "https://stats.uptimerobot.com/oCZnFjfe1c", since: "2026-11-30" });
    expect(c.page.upcoming.map((u) => [u.label, u.title, u.issue])).toEqual([
      ["Daily", "Today's demo video", 59],
      ["Daily", "Usage and health", 60],
    ]);
  });

  it("has the requirement ID pattern the fetchers hardcoded before #47, so parity holds", () => {
    expect(requirementPattern(loadConfig()).source).toBe(/\b(?:FR|NFR)-\d+\b/.source);
  });

  it("lists in progress, then in review, as \"we're handling it\"", () => {
    expect(handlingStatuses(loadConfig())).toEqual(["In Progress", "In Review"]);
  });
});

describe("the my-team-is-better pilot config (phase 1b)", () => {
  const path = new URL("fixtures/config/my-team-is-better.json", import.meta.url).pathname;

  it("is valid with a missing In Review column, no glossary and every module off", () => {
    const c = loadConfig(path);
    expect(c.board.status.inReview).toBeUndefined();
    expect(handlingStatuses(c)).toEqual(["In Progress"]);
    expect(c.board.status.needsYou).toBe("Needs founder");
    expect(c.app.health).toEqual({ path: "/health", reportsCommit: false });
    expect(c.glossary).toBeUndefined();
    expect(c.modules).toEqual({ progress: false, demo: false, events: false });
    expect(c.page.upcoming).toEqual([]);
  });

  it("can be chosen with DASHBOARD_CONFIG", () => {
    const before = process.env.DASHBOARD_CONFIG;
    process.env.DASHBOARD_CONFIG = path;
    try {
      expect(loadConfig().project.name).toBe("My Team Is Better");
    } finally {
      if (before === undefined) delete process.env.DASHBOARD_CONFIG;
      else process.env.DASHBOARD_CONFIG = before;
    }
  });
});

describe("a broken config stops with a plain-words reason (K-5, P-2)", () => {
  const fails = (text: string) => {
    try {
      parseConfig(text);
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      return (err as Error).message;
    }
    throw new Error("expected a ConfigError");
  };

  it("names a missing field", () => {
    expect(fails(withChange((c) => delete c.board.number))).toContain('/board is missing "number"');
  });
  it("names an unknown field, so a typo isn't silently ignored", () => {
    expect(fails(withChange((c) => (c.board.colour = "x")))).toContain('/board has an unknown field "colour"');
  });
  it("names a wrong type", () => {
    expect(fails(withChange((c) => (c.board.number = "5")))).toContain("/board/number must be integer");
  });
  it("needs the glossary source when progress is on", () => {
    expect(fails(withChange((c) => delete c.glossary))).toContain('is missing "glossary"');
  });
  it("needs the demo settings when the demo is on", () => {
    expect(fails(withChange((c) => delete c.demo))).toContain('is missing "demo"');
  });
  it("refuses an organization-owned board, which isn't read yet", () => {
    expect(fails(withChange((c) => (c.board.ownerType = "organization")))).toContain("/board/ownerType must be equal to one of the allowed values");
  });
  it("refuses a bad regular expression and an unknown time zone", () => {
    expect(fails(withChange((c) => (c.requirements.idPattern = "(FR")))).toContain("idPattern is not a valid regular expression");
    expect(fails(withChange((c) => (c.dashboard.timezone = "Mars/Olympus")))).toContain('"Mars/Olympus" is not a known time zone');
  });
  it("says when the JSON itself is broken or the file is missing", () => {
    expect(fails("{ not json")).toContain("is not valid JSON");
    expect(() => loadConfig("/nonexistent/dashboard.config.json")).toThrow("does not exist");
  });
});
