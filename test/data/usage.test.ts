/**
 * The app's usage and AI cost for one UTC day (#7, D-7) from GET <app>/ops/daily-stats. Every test
 * stubs fetch and rejects any URL it doesn't expect, so nothing reaches the network (P-6).
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSnapshot, summaryLine } from "../../src/fetch/build-snapshot.ts";
import { fetchUsage, usageDay, usagePricesUrl, type UsageInput } from "../../src/fetch/usage.ts";
import type { Snapshot, Usage } from "../../src/types.ts";
import { testConfig } from "./test-config.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const TOKEN = "ops-usage-test-token-7d1e4b"; // fake, but must never surface anywhere (P-6)
const APP = "https://app.example";
const NOW = new Date("2026-11-29T13:02:25.538Z");
const DAY = "2026-11-28";
const PRICES = "https://github.com/daveharmswebdev/chess-tutor/blob/main/config/models.json";

interface Call {
  url: string;
  auth: string | null;
}
const body = (text: string, status = 200) => new Response(text, { status, headers: { "Content-Type": "application/json" } });
const stats = () => JSON.parse(fixture("daily-stats.json")) as Record<string, unknown> & { player: Record<string, unknown>; demo: Record<string, unknown> };

/** Stubs fetch for GET <APP>/ops/daily-stats only; anything else rejects. */
function stubStats(answer: () => Response | Promise<Response>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url: url.toString(), auth: new Headers(init?.headers).get("authorization") });
    if (url.origin === APP && url.pathname === "/ops/daily-stats") return answer();
    throw new Error(`unexpected network call in test: ${url}`);
  });
  return calls;
}

function input(over: Partial<UsageInput> = {}): UsageInput {
  return { appUrl: APP, path: "/ops/daily-stats", token: TOKEN, pricesUrl: PRICES, date: "2026-11-29", now: NOW, ...over };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const UNREADABLE = "The app's usage numbers came back in a form the dashboard could not read.";
const noToken = (u: Usage) => expect(JSON.stringify(u)).not.toContain(TOKEN);

describe("fetchUsage reads the app's daily stats (D-7)", () => {
  it("copies player and demo counts as sent and sets pricesUrl", async () => {
    stubStats(() => body(fixture("daily-stats.json")));
    const u = await fetchUsage(input());
    expect(u).toEqual({ checkedAt: NOW.toISOString(), stats: JSON.parse(fixture("daily-stats.json")), unavailable: null, pricesUrl: PRICES });
  });

  it("asks for the day before the snapshot's date, with the bearer token", async () => {
    const calls = stubStats(() => body(fixture("daily-stats.json")));
    await fetchUsage(input());
    expect(calls).toEqual([{ url: `${APP}/ops/daily-stats?date=${DAY}`, auth: `Bearer ${TOKEN}` }]);
  });

  it("drops fields the app sends that the contract doesn't know (P-6)", async () => {
    const s = stats();
    s.secretNote = "x";
    s.player.emails = ["someone@example.com"];
    (s.player.claude as Record<string, unknown>).apiKey = "sk-nope";
    (s.demo.tutorLatencyMs as Record<string, unknown>).p99 = 9000;
    stubStats(() => body(JSON.stringify(s)));
    const u = await fetchUsage(input());
    expect(u.stats).toEqual(JSON.parse(fixture("daily-stats.json")));
    expect(JSON.stringify(u)).not.toMatch(/secretNote|emails|apiKey|p99|sk-nope/);
  });

  it("keeps p50/p95 null and empty errors on a day with no replies (the empty day)", async () => {
    const s = stats();
    s.player = { gamesStarted: 0, tutorReplies: 0, tutorLatencyMs: { p50: null, p95: null }, errors: {}, claude: { requests: 0, inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, spendUsd: 0 } };
    stubStats(() => body(JSON.stringify(s)));
    const u = await fetchUsage(input());
    expect(u.unavailable).toBeNull();
    expect(u.stats!.player.tutorLatencyMs).toEqual({ p50: null, p95: null });
    expect(u.stats!.player.errors).toEqual({});
  });

  it("pricesUrl null passes through", async () => {
    stubStats(() => body(fixture("daily-stats.json")));
    expect((await fetchUsage(input({ pricesUrl: null }))).pricesUrl).toBeNull();
  });
});

describe("the usage day follows the snapshot's local date, not the run time (#7, P-5)", () => {
  /** The ?date= fetchUsage actually asks for. */
  const asked = async (date: string, now: string): Promise<string | null> => {
    const calls = stubStats(() => body("{}", 500));
    await fetchUsage(input({ date, now: new Date(now) }));
    return new URL(calls[0]!.url).searchParams.get("date");
  };

  it("(a) Chicago, 07:00 CST on Nov 29: asks Nov 28", async () => {
    expect(await asked("2026-11-29", "2026-11-29T13:00:00Z")).toBe("2026-11-28");
    expect(usageDay("2026-11-29", new Date("2026-11-29T13:00:00Z"))).toBe("2026-11-28");
  });

  it("(b) Chicago, 19:30 CST on Nov 29 (01:30Z Nov 30): still asks Nov 28", async () => {
    expect(await asked("2026-11-29", "2026-11-30T01:30:00Z")).toBe("2026-11-28");
    expect(usageDay("2026-11-29", new Date("2026-11-30T01:30:00Z"))).toBe("2026-11-28");
  });

  it("(c) Chicago, 17:00 CST on Nov 29 (23:00Z): asks Nov 28", async () => {
    expect(await asked("2026-11-29", "2026-11-29T23:00:00Z")).toBe("2026-11-28");
  });

  it("(d) Tokyo, 01:00 JST on Nov 30 (16:00Z Nov 29): Nov 29 has not ended in UTC, so asks Nov 28", async () => {
    expect(await asked("2026-11-30", "2026-11-29T16:00:00Z")).toBe("2026-11-28");
    // Once Nov 29 has ended in UTC (09:00 JST Nov 30), the day before the local date is used.
    expect(usageDay("2026-11-30", new Date("2026-11-30T00:00:00Z"))).toBe("2026-11-29");
  });

  it("(e) across a month and year boundary: 2027-01-01 asks 2026-12-31", async () => {
    expect(await asked("2027-01-01", "2027-01-01T13:00:00Z")).toBe("2026-12-31");
    expect(usageDay("2026-03-01", new Date("2026-03-01T13:00:00Z"))).toBe("2026-02-28");
  });

});

describe("usagePricesUrl links the app's per-model prices (P-4)", () => {
  it("is the file on the app's branch when pricing is configured", () => {
    expect(usagePricesUrl(testConfig())).toBe(PRICES);
  });
  it("is null when pricing is absent", () => {
    expect(usagePricesUrl(testConfig((c) => delete c.usage!.pricing))).toBeNull();
    expect(usagePricesUrl(testConfig((c) => delete c.usage))).toBeNull();
  });
});

describe("fetchUsage degrades in plain words (P-2) and never shows the token (P-6)", () => {
  const unavailable = async (over: Partial<UsageInput>, answer: () => Response | Promise<Response>, reason: string) => {
    stubStats(answer);
    const u = await fetchUsage(input(over));
    expect(u).toEqual({ checkedAt: NOW.toISOString(), stats: null, unavailable: reason, pricesUrl: PRICES });
    noToken(u);
    return u;
  };
  const neverCalled = () => {
    throw new Error("should not be called");
  };

  it("no app address", async () => {
    const calls = stubStats(neverCalled);
    const u = await fetchUsage(input({ appUrl: null }));
    expect(u.unavailable).toBe("The app's address is not known, so its usage numbers could not be read.");
    expect(u.stats).toBeNull();
    expect(calls).toEqual([]);
  });

  it("no token: unset or blank", async () => {
    const calls = stubStats(neverCalled);
    for (const token of [undefined, "", "   "]) {
      const u = await fetchUsage(input({ token }));
      expect(u).toMatchObject({ stats: null, unavailable: "The dashboard's access to the app's usage numbers is not set up." });
    }
    expect(calls).toEqual([]);
  });

  it("timeout", async () => {
    await unavailable({}, () => Promise.reject(Object.assign(new Error(`timed out ${TOKEN}`), { name: "TimeoutError" })), "The app's usage numbers did not answer within 30 seconds.");
  });

  it("bounds the request with a timeout signal", async () => {
    let signal: AbortSignal | null | undefined;
    vi.stubGlobal("fetch", async (_u: string | URL, init?: RequestInit) => {
      signal = init?.signal;
      return body(fixture("daily-stats.json"));
    });
    await fetchUsage(input());
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it("network error", async () => {
    await unavailable({}, () => Promise.reject(new TypeError(`fetch failed ${TOKEN}`)), "The app's usage numbers could not be reached.");
  });

  it("404: switched off", async () => {
    await unavailable({}, () => body("{}", 404), "The app's usage numbers are switched off.");
  });

  it("401: token not accepted", async () => {
    await unavailable({}, () => body(`{"error":"bad token ${TOKEN}"}`, 401), "The app did not accept the dashboard's access to its usage numbers.");
  });

  it("503: event store not configured", async () => {
    await unavailable({}, () => body('{"error":"the ops event store is not configured"}', 503), "The app's usage records are not set up.");
  });

  it("500 and 400: the status, no body", async () => {
    await unavailable({}, () => body('{"error":"boom"}', 500), "The app's usage numbers answered with an error (HTTP 500).");
    await unavailable({}, () => body('{"error":"future date"}', 400), "The app's usage numbers answered with an error (HTTP 400).");
  });

  it("not JSON", async () => {
    await unavailable({}, () => body("<html>oops</html>"), UNREADABLE);
  });

  it("version 2", async () => {
    await unavailable({}, () => body(JSON.stringify({ ...stats(), version: 2 })), UNREADABLE);
  });

  it("a negative, non-numeric or non-finite count", async () => {
    const bad: Array<(s: ReturnType<typeof stats>) => void> = [
      (s) => (s.player.gamesStarted = -1),
      (s) => (s.player.tutorReplies = "3"),
      (s) => ((s.demo.claude as Record<string, unknown>).spendUsd = -0.01),
      (s) => ((s.demo.claude as Record<string, unknown>).inputTokens = null),
      (s) => ((s.player.tutorLatencyMs as Record<string, unknown>).p95 = -5),
      (s) => ((s.player.tutorLatencyMs as Record<string, unknown>).p50 = "fast"),
      (s) => (s.player.errors = { invalid_reply: -1 }),
      (s) => (s.player.errors = { invalid_reply: "1" }),
      (s) => (s.player.errors = [1]),
      (s) => delete s.demo.claude,
      (s) => delete (s as Record<string, unknown>).player,
      (s) => (s.generatedAt = 5),
    ];
    for (const edit of bad) {
      const s = stats();
      edit(s);
      await unavailable({}, () => body(JSON.stringify(s)), UNREADABLE);
    }
    // 1e400 parses as Infinity.
    await unavailable({}, () => body(fixture("daily-stats.json").replace('"gamesStarted": 4', '"gamesStarted": 1e400')), UNREADABLE);
  });

  it("null or an array as the whole answer", async () => {
    await unavailable({}, () => body("null"), UNREADABLE);
    await unavailable({}, () => body("[]"), UNREADABLE);
  });

  it("a date other than the one asked for", async () => {
    await unavailable({}, () => body(JSON.stringify({ ...stats(), date: "2026-11-27" })), UNREADABLE);
  });
});

// ---------------------------------------------------------------- in the snapshot (#7, O-4)

const ENV = { GH_TOKEN: "test-gh-token", RENDER_API_KEY: "", OPS_STATS_TOKEN: TOKEN, APP_URL: APP };
const GH = {
  pulls: "https://api.github.com/repos/daveharmswebdev/chess-tutor/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=100&page=1",
  graphql: "https://api.github.com/graphql",
  runs: "https://api.github.com/repos/daveharmswebdev/chess-tutor/actions/runs?branch=main&status=completed&per_page=10",
  health: `${APP}/api/health`,
};
const EMPTY_BOARD = JSON.stringify({ data: { user: { projectV2: { url: "https://github.com/users/daveharmswebdev/projects/5", items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } } });

/** An empty GitHub day and a healthy app; daily-stats answers with `stats`. Any other URL rejects. */
function stubDay(statsAnswer: () => Response): string[] {
  const urls: string[] = [];
  const routes: Record<string, () => Response> = {
    [GH.pulls]: () => body("[]"),
    [GH.graphql]: () => body(EMPTY_BOARD),
    [GH.runs]: () => body(JSON.stringify({ workflow_runs: [] })),
    [GH.health]: () => body('{"status":"ok"}'),
    [`${APP}/ops/daily-stats?date=${DAY}`]: statsAnswer,
  };
  vi.stubGlobal("fetch", async (u: string | URL) => {
    const url = String(u);
    urls.push(url);
    const route = routes[url];
    if (!route) throw new Error(`unexpected network call in test: ${url}`);
    return route();
  });
  return urls;
}
/** Only the usage module on, so the test needs no glossary files. */
const usageOnly = (edit?: Parameters<typeof testConfig>[0]) =>
  testConfig((c) => {
    c.modules = { progress: false, demo: false, events: false, usage: true };
    edit?.(c);
  });

describe("buildSnapshot sets usage when config.modules.usage is true (#7, K-2)", () => {
  const build = (config = usageOnly(), warnings: string[] = []): Promise<Snapshot> =>
    buildSnapshot({ config, env: ENV, now: NOW, root: "/nonexistent/", warn: (m) => warnings.push(m), gitHubOptions: { sleep: async () => {} } });

  it("on: usage is read and the summary line reports the AI spend", async () => {
    const urls = stubDay(() => body(fixture("daily-stats.json")));
    const warnings: string[] = [];
    const s = await build(usageOnly(), warnings);
    expect(urls).toContain(`${APP}/ops/daily-stats?date=${DAY}`);
    expect(s.usage).toEqual({ checkedAt: NOW.toISOString(), stats: JSON.parse(fixture("daily-stats.json")), unavailable: null, pricesUrl: PRICES });
    expect(warnings).toEqual([]);
    // 0.4213 + 0.0871 = 0.5084
    expect(summaryLine("out.json", s)).toMatch(/, app events off, usage \$0\.51 AI \(2026-11-28\), uptime off$/);
  });

  it("an evening rebuild after 00:00Z asks the same day as the morning one (P-5)", async () => {
    const urls = stubDay(() => body(fixture("daily-stats.json")));
    const evening = new Date("2026-11-30T01:30:00Z"); // 19:30 CST on Nov 29
    const s = await buildSnapshot({ config: usageOnly(), env: ENV, now: evening, root: "/nonexistent/", warn: () => {}, gitHubOptions: { sleep: async () => {} } });
    expect(s.date).toBe("2026-11-29");
    expect(urls).toContain(`${APP}/ops/daily-stats?date=${DAY}`);
    expect(s.usage).toMatchObject({ unavailable: null, stats: { date: DAY } });
  });

  it("on without pricing: pricesUrl null", async () => {
    stubDay(() => body(fixture("daily-stats.json")));
    const s = await build(usageOnly((c) => delete c.usage!.pricing));
    expect(s.usage).toMatchObject({ unavailable: null, pricesUrl: null });
  });

  it("on and failing: stats null, one warning, the summary says unavailable, no token anywhere", async () => {
    stubDay(() => body("{}", 401));
    const warnings: string[] = [];
    const s = await build(usageOnly(), warnings);
    const reason = "The app did not accept the dashboard's access to its usage numbers.";
    expect(s.usage).toMatchObject({ stats: null, unavailable: reason });
    expect(warnings).toEqual([`Warning: usage unavailable: ${reason}`]);
    expect(summaryLine("out.json", s)).toMatch(/, usage unavailable, uptime off$/);
    expect(JSON.stringify(s) + warnings.join("\n")).not.toContain(TOKEN);
  });

  it("on without the token: unavailable, no request to the app's stats", async () => {
    const urls = stubDay(() => body(fixture("daily-stats.json")));
    const s = await buildSnapshot({ config: usageOnly(), env: { ...ENV, OPS_STATS_TOKEN: "" }, now: NOW, root: "/nonexistent/", warn: () => {} });
    expect(s.usage).toMatchObject({ stats: null, unavailable: "The dashboard's access to the app's usage numbers is not set up." });
    expect(urls.some((u) => u.includes("/ops/"))).toBe(false);
  });

  it("off or absent: no usage key and no request to the app's stats", async () => {
    for (const usage of [false, undefined]) {
      const urls = stubDay(() => body(fixture("daily-stats.json")));
      const s = await build(usageOnly((c) => (c.modules.usage = usage)));
      expect("usage" in s).toBe(false);
      expect(urls.some((u) => u.includes("/ops/"))).toBe(false);
      expect(summaryLine("out.json", s)).toMatch(/, usage off, uptime off$/);
    }
  });
});
