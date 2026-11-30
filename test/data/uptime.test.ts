/**
 * The app's 7-day uptime from UptimeRobot's v3 API (#2, D-1, O-3). The fixture is built from the
 * MonitorUptimeStatsDto in UptimeRobot's OpenAPI spec (no recorded response yet). Every test stubs
 * fetch and rejects any URL it doesn't expect, so nothing reaches the network (P-6).
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSnapshot, summaryLine } from "../../src/fetch/build-snapshot.ts";
import { fetchUptime, type UptimeInput } from "../../src/fetch/uptime.ts";
import type { Snapshot, Uptime } from "../../src/types.ts";
import { testConfig } from "./test-config.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const KEY = "uptime-test-key-u9f3c2a1"; // fake, but must never surface anywhere (P-6)
const NOW = new Date("2026-11-29T13:02:25.538Z");
const FROM = "2026-11-22T13:02:25.538Z";
const MONITOR = 804856909;
const STATUS_PAGE = "https://stats.uptimerobot.com/oCZnFjfe1c";
const API = `https://api.uptimerobot.com/v3/monitors/${MONITOR}/stats/uptime`;
const STATS_URL = `${API}?from=${encodeURIComponent(FROM)}&to=${encodeURIComponent(NOW.toISOString())}`;

const body = (text: string, status = 200) => new Response(text, { status, headers: { "Content-Type": "application/json" } });
const dto = () => JSON.parse(fixture("uptimerobot-uptime.json")) as Record<string, unknown>;

interface Call {
  url: string;
  auth: string | null;
  accept: string | null;
  signal: AbortSignal | null | undefined;
}

/** Stubs fetch for the monitor's uptime endpoint only; anything else rejects. */
function stubMonitor(answer: () => Response | Promise<Response>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    calls.push({ url: url.toString(), auth: headers.get("authorization"), accept: headers.get("accept"), signal: init?.signal });
    if (`${url.origin}${url.pathname}` === API) return answer();
    throw new Error(`unexpected network call in test: ${url}`);
  });
  return calls;
}

function input(over: Partial<UptimeInput> = {}): UptimeInput {
  return { uptime: { provider: "uptimerobot", monitorId: MONITOR, statusPage: STATUS_PAGE }, key: KEY, now: NOW, ...over };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const UNREADABLE = "The uptime monitor's answer came back in a form the dashboard could not read.";
const noKey = (u: Uptime) => expect(JSON.stringify(u)).not.toContain(KEY);

describe("fetchUptime reads the monitor's 7-day uptime (D-1, O-3)", () => {
  it("maps every field, ratio unrounded, and links the public status page (P-4)", async () => {
    stubMonitor(() => body(fixture("uptimerobot-uptime.json")));
    const u = await fetchUptime(input());
    expect(u).toEqual({
      checkedAt: NOW.toISOString(),
      provider: "uptimerobot",
      days: 7,
      stats: { ratio: 99.85119047619048, downtimeSeconds: 900, incidents: 2, from: FROM, to: NOW.toISOString() },
      unavailable: null,
      url: STATUS_PAGE,
    });
    noKey(u);
  });

  it("asks for the monitor's last 7 days with the bearer key, JSON and a timeout signal", async () => {
    const calls = stubMonitor(() => body(fixture("uptimerobot-uptime.json")));
    await fetchUptime(input());
    expect(calls).toHaveLength(1);
    const [call] = calls;
    const url = new URL(call!.url);
    expect(`${url.origin}${url.pathname}`).toBe(API);
    expect(url.searchParams.get("from")).toBe(FROM);
    expect(url.searchParams.get("to")).toBe(NOW.toISOString());
    expect(call!.url).toBe(STATS_URL);
    expect(call!.auth).toBe(`Bearer ${KEY}`);
    expect(call!.accept).toBe("application/json");
    expect(call!.signal).toBeInstanceOf(AbortSignal);
  });

  it("drops fields the contract doesn't declare (mtbf, anything extra)", async () => {
    const d = dto();
    d.monitor_name = "secret name";
    d.mtbf = null;
    stubMonitor(() => body(JSON.stringify(d)));
    const u = await fetchUptime(input());
    expect(u.unavailable).toBeNull();
    expect(JSON.stringify(u)).not.toMatch(/mtbf|monitor_name|secret name/);
  });

  it("a perfect week: 100%, no downtime, no incidents (the empty case)", async () => {
    stubMonitor(() => body(JSON.stringify({ ...dto(), uptime: 100, total_downtime_seconds: 0, incident_count: 0, mtbf: null })));
    const u = await fetchUptime(input());
    expect(u.stats).toMatchObject({ ratio: 100, downtimeSeconds: 0, incidents: 0 });
    expect(u.unavailable).toBeNull();
  });
});

describe("fetchUptime degrades in plain words (P-2) and never shows the key (P-6)", () => {
  const unavailable = async (answer: () => Response | Promise<Response>, reason: string) => {
    stubMonitor(answer);
    const u = await fetchUptime(input());
    expect(u).toEqual({ checkedAt: NOW.toISOString(), provider: "uptimerobot", days: 7, stats: null, unavailable: reason, url: STATUS_PAGE });
    noKey(u);
    return u;
  };
  const neverCalled = () => {
    throw new Error("should not be called");
  };

  it("no uptime section in the config: no request", async () => {
    const calls = stubMonitor(neverCalled);
    const u = await fetchUptime(input({ uptime: undefined }));
    expect(u).toMatchObject({ provider: "uptimerobot", days: 7, stats: null, unavailable: "The uptime monitor is not set in the dashboard config." });
    expect(calls).toEqual([]);
  });

  it("no key: unset, empty or blank, and no request", async () => {
    const calls = stubMonitor(neverCalled);
    for (const key of [undefined, "", "   "]) {
      const u = await fetchUptime(input({ key }));
      expect(u).toEqual({ checkedAt: NOW.toISOString(), provider: "uptimerobot", days: 7, stats: null, unavailable: "The dashboard's access to the uptime monitor is not set up.", url: STATUS_PAGE });
    }
    expect(calls).toEqual([]);
  });

  it("timeout", async () => {
    await unavailable(() => Promise.reject(Object.assign(new Error(`timed out ${KEY}`), { name: "TimeoutError" })), "The uptime monitor did not answer within 30 seconds.");
  });

  it("network error", async () => {
    await unavailable(() => Promise.reject(new TypeError(`fetch failed ${KEY}`)), "The uptime monitor could not be reached.");
  });

  it("401: key not accepted", async () => {
    await unavailable(() => body(`{"code":"000-005","message":"bad key ${KEY}"}`, 401), "The uptime monitor did not accept the dashboard's key.");
  });

  it("403: key not allowed", async () => {
    await unavailable(() => body('{"code":"000-006","message":"forbidden"}', 403), "The uptime monitor's key is not allowed to read the uptime figures.");
  });

  it("404: unknown monitor", async () => {
    await unavailable(() => body('{"code":"404","message":"not found"}', 404), "The uptime monitor could not find the app's monitor.");
  });

  it("429: rate limited, exactly one call (no retry)", async () => {
    const calls = stubMonitor(() => body('{"code":"000-014","message":"slow down"}', 429));
    const u = await fetchUptime(input());
    expect(u.unavailable).toBe("The uptime monitor asked the dashboard to wait; the next update will try again.");
    expect(calls).toHaveLength(1);
  });

  it("500 and 400: the status, no body or code", async () => {
    const u = await unavailable(() => body('{"code":"999","message":"boom"}', 500), "The uptime monitor answered with an error (HTTP 500).");
    expect(JSON.stringify(u)).not.toMatch(/boom|999/);
    await unavailable(() => body('{"code":"x","message":"bad"}', 400), "The uptime monitor answered with an error (HTTP 400).");
  });

  it("not JSON", async () => {
    await unavailable(() => body("<html>oops</html>"), UNREADABLE);
  });

  it("null, an array or an empty object as the whole answer", async () => {
    for (const text of ["null", "[]", "{}"]) await unavailable(() => body(text), UNREADABLE);
  });

  it("a body missing a field", async () => {
    for (const field of ["uptime", "total_downtime_seconds", "incident_count", "from", "to"]) {
      const d = dto();
      delete d[field];
      await unavailable(() => body(JSON.stringify(d)), UNREADABLE);
    }
  });

  it("values out of range or of the wrong type", async () => {
    const bad: Array<Record<string, unknown>> = [
      { uptime: 101 },
      { uptime: -0.1 },
      { uptime: "99.9" },
      { uptime: null },
      { total_downtime_seconds: -1 },
      { total_downtime_seconds: "0" },
      { incident_count: 1.5 },
      { incident_count: -1 },
      { from: "" },
      { to: 5 },
    ];
    for (const edit of bad) await unavailable(() => body(JSON.stringify({ ...dto(), ...edit })), UNREADABLE);
    // 1e400 parses as Infinity.
    await unavailable(() => body(fixture("uptimerobot-uptime.json").replace('"total_downtime_seconds": 900', '"total_downtime_seconds": 1e400')), UNREADABLE);
  });
});

describe("fetchUptime rejects a body that differs from the spec rather than show a wrong figure (P-2, P-7)", () => {
  const WINDOW = 7 * 86_400; // seconds between the fixture's from and to
  const read = async (edit: Record<string, unknown>) => {
    stubMonitor(() => body(JSON.stringify({ ...dto(), ...edit })));
    return fetchUptime(input());
  };

  it("the round 1 fixture still maps", async () => {
    const u = await read({});
    expect(u.unavailable).toBeNull();
    expect(u.stats).toEqual({ ratio: 99.85119047619048, downtimeSeconds: 900, incidents: 2, from: FROM, to: NOW.toISOString() });
  });

  it("a 0..1 fraction (0.9985 with 900 s down) is unreadable", async () => {
    expect(await read({ uptime: 0.9985, total_downtime_seconds: 900 })).toMatchObject({ stats: null, unavailable: UNREADABLE });
  });

  it("a ratio of 1% or less is accepted when the app was down for nearly the whole window", async () => {
    const half = await read({ uptime: 0.5, total_downtime_seconds: 0.99 * WINDOW });
    expect(half).toMatchObject({ unavailable: null, stats: { ratio: 0.5, downtimeSeconds: 0.99 * WINDOW } });
    const zero = await read({ uptime: 0, total_downtime_seconds: WINDOW });
    expect(zero).toMatchObject({ unavailable: null, stats: { ratio: 0, downtimeSeconds: WINDOW } });
  });

  it("from or to that is not a date is unreadable", async () => {
    expect(await read({ from: "yesterday" })).toMatchObject({ stats: null, unavailable: UNREADABLE });
    expect(await read({ to: "soon" })).toMatchObject({ stats: null, unavailable: UNREADABLE });
  });

  it("to before (or equal to) from is unreadable", async () => {
    expect(await read({ from: NOW.toISOString(), to: FROM })).toMatchObject({ stats: null, unavailable: UNREADABLE });
    expect(await read({ from: FROM, to: FROM })).toMatchObject({ stats: null, unavailable: UNREADABLE });
  });

  it("more downtime than the window (plus a minute) is unreadable", async () => {
    expect(await read({ uptime: 0, total_downtime_seconds: WINDOW + 3600 })).toMatchObject({ stats: null, unavailable: UNREADABLE });
    expect(await read({ uptime: 0, total_downtime_seconds: WINDOW + 60 })).toMatchObject({ unavailable: null });
  });
});

// ---------------------------------------------------------------- in the snapshot (#2, O-4)

const ENV = { GH_TOKEN: "test-gh-token", RENDER_API_KEY: "", OPS_STATS_TOKEN: "", APP_URL: "https://app.example", UPTIME_API_KEY: KEY };
const GH = {
  pulls: "https://api.github.com/repos/daveharmswebdev/chess-tutor/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=100&page=1",
  graphql: "https://api.github.com/graphql",
  runs: "https://api.github.com/repos/daveharmswebdev/chess-tutor/actions/runs?branch=main&status=completed&per_page=10",
  health: "https://app.example/api/health",
};
const EMPTY_BOARD = JSON.stringify({ data: { user: { projectV2: { url: "https://github.com/users/daveharmswebdev/projects/5", items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } } });

/** An empty GitHub day and a healthy app; the monitor answers with `uptimeAnswer`. Any other URL rejects. */
function stubDay(uptimeAnswer: () => Response | Promise<Response>): string[] {
  const urls: string[] = [];
  const routes: Record<string, () => Response | Promise<Response>> = {
    [GH.pulls]: () => body("[]"),
    [GH.graphql]: () => body(EMPTY_BOARD),
    [GH.runs]: () => body(JSON.stringify({ workflow_runs: [] })),
    [GH.health]: () => body('{"status":"ok"}'),
    [STATS_URL]: uptimeAnswer,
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
/** Only the uptime module on, so the test needs no glossary files or app tokens. */
const uptimeOnly = (edit?: Parameters<typeof testConfig>[0]) =>
  testConfig((c) => {
    c.modules = { progress: false, demo: false, events: false, usage: false, uptime: true };
    edit?.(c);
  });

describe("buildSnapshot sets status.uptime when config.modules.uptime is true (#2, K-2)", () => {
  const build = (config = uptimeOnly(), warnings: string[] = [], env: Record<string, string | undefined> = ENV): Promise<Snapshot> =>
    buildSnapshot({ config, env, now: NOW, root: "/nonexistent/", warn: (m) => warnings.push(m), gitHubOptions: { sleep: async () => {} } });

  it("on: the monitor is read once and the summary line reports the ratio as sent", async () => {
    const urls = stubDay(() => body(fixture("uptimerobot-uptime.json")));
    const warnings: string[] = [];
    const s = await build(uptimeOnly(), warnings);
    expect(urls.filter((u) => u.startsWith("https://api.uptimerobot.com/"))).toEqual([STATS_URL]);
    expect(s.status.uptime).toEqual({
      checkedAt: NOW.toISOString(),
      provider: "uptimerobot",
      days: 7,
      stats: { ratio: 99.85119047619048, downtimeSeconds: 900, incidents: 2, from: FROM, to: NOW.toISOString() },
      unavailable: null,
      url: STATUS_PAGE,
    });
    expect(warnings).toEqual([]);
    expect(summaryLine("out.json", s)).toMatch(/, usage off, uptime 99\.85119047619048% \(7 d\)$/);
  });

  it("on and failing: the snapshot still builds, stats null, one warning, summary says unavailable, no key anywhere", async () => {
    stubDay(() => body(`{"code":"000-005","message":"${KEY}"}`, 401));
    const warnings: string[] = [];
    const s = await build(uptimeOnly(), warnings);
    const reason = "The uptime monitor did not accept the dashboard's key.";
    expect(s.status.uptime).toMatchObject({ stats: null, unavailable: reason, url: STATUS_PAGE });
    expect(s.status.health).toMatchObject({ ok: true });
    expect(warnings).toEqual([`Warning: uptime unavailable: ${reason}`]);
    expect(summaryLine("out.json", s)).toMatch(/, uptime unavailable$/);
    expect(JSON.stringify(s) + warnings.join("\n") + summaryLine("out.json", s)).not.toContain(KEY);
  });

  it("on with the monitor unreachable: still builds (P-2)", async () => {
    stubDay(() => Promise.reject(new TypeError(`fetch failed ${KEY}`)));
    const s = await build();
    expect(s.status.uptime).toMatchObject({ stats: null, unavailable: "The uptime monitor could not be reached." });
    expect(JSON.stringify(s)).not.toContain(KEY);
  });

  it("on without the key: unavailable, no request to the monitor", async () => {
    const urls = stubDay(() => body(fixture("uptimerobot-uptime.json")));
    const warnings: string[] = [];
    const s = await build(uptimeOnly(), warnings, { ...ENV, UPTIME_API_KEY: undefined });
    const reason = "The dashboard's access to the uptime monitor is not set up.";
    expect(s.status.uptime).toMatchObject({ stats: null, unavailable: reason });
    expect(warnings).toEqual([`Warning: uptime unavailable: ${reason}`]);
    expect(urls.some((u) => u.includes("uptimerobot"))).toBe(false);
  });

  it("on without config.uptime: unavailable in plain words, no request", async () => {
    const urls = stubDay(() => body(fixture("uptimerobot-uptime.json")));
    const s = await build(uptimeOnly((c) => delete c.uptime));
    expect(s.status.uptime).toMatchObject({ stats: null, unavailable: "The uptime monitor is not set in the dashboard config." });
    expect(urls.some((u) => u.includes("uptimerobot"))).toBe(false);
  });

  it("off or absent: no uptime key in status and no request to the monitor", async () => {
    for (const uptime of [false, undefined]) {
      const urls = stubDay(() => body(fixture("uptimerobot-uptime.json")));
      const warnings: string[] = [];
      const s = await build(uptimeOnly((c) => (c.modules.uptime = uptime)), warnings);
      expect("uptime" in s.status).toBe(false);
      expect(urls.some((u) => u.includes("uptimerobot"))).toBe(false);
      expect(warnings).toEqual([]);
      expect(summaryLine("out.json", s)).toMatch(/, usage off, uptime off$/);
    }
  });
});
