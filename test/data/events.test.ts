import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAppEvents, type AppEventsInput } from "../../src/fetch/events.ts";
import type { Glossary } from "../../src/fetch/progress.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const glossary = JSON.parse(readFileSync(new URL("./fixtures/glossary-golden.json", import.meta.url), "utf8")) as Glossary;
const label = (code: string) => glossary.events!.find((e) => e.code === code)!.label;

const TOKEN = "ops-test-token-5f2c9a"; // fake, but must never surface anywhere (P-6)
const SHA = "b4284ad0c2f1e3a4b5c6d7e8f90123456789abcd";

interface Call {
  url: string;
  auth: string | null;
}

/** Stub global fetch by ?date= value; any other URL rejects, so no test can reach the network (P-6). */
function stubDays(days: Record<string, () => Response | Promise<Response>>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url: url.toString(), auth: new Headers(init?.headers).get("authorization") });
    const day = url.searchParams.get("date") ?? "";
    if (url.origin === "https://app.example" && url.pathname === "/ops/events" && days[day]) return days[day]();
    throw new Error(`unexpected network call in test: ${url}`);
  });
  return calls;
}
const body = (text: string, status = 200) => new Response(text, { status, headers: { "Content-Type": "application/json" } });
const feed = (date: string, events: unknown[]) => body(JSON.stringify({ version: 1, date, generatedAt: `${date}T23:59:00.000Z`, events }));

function input(over: Partial<AppEventsInput> = {}): AppEventsInput {
  return {
    appUrl: "https://app.example",
    path: "/ops/events",
    token: TOKEN,
    repo: "o/r",
    date: "2026-11-28",
    timezone: "America/Chicago",
    glossary,
    now: new Date("2026-11-29T12:00:00Z"),
    ...over,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fetchAppEvents reads the app's day (D-8)", () => {
  it("merges both UTC days, keeps only the local day, drops demo events and sorts by time", async () => {
    const calls = stubDays({
      "2026-11-29": () => body(fixture("ops-events-2026-11-29.json")), // answered first: order must not matter
      "2026-11-28": () => body(fixture("ops-events-2026-11-28.json")),
    });
    const r = await fetchAppEvents(input());
    expect(calls.map((c) => new URL(c.url).searchParams.get("date")).sort()).toEqual(["2026-11-28", "2026-11-29"]);
    expect(r.unavailable).toBeNull();
    expect(r.unworded).toBe(0);
    expect(r.events).toEqual([
      { at: "2026-11-28T14:02:11.000Z", code: "deploy.live", label: label("deploy.live"), commit: SHA, commitUrl: `https://github.com/o/r/commit/${SHA}` },
      { at: "2026-11-28T15:30:00.000Z", code: "tutor.reply", label: label("tutor.reply"), latencyMs: 2140 },
      { at: "2026-11-28T18:45:00.000Z", code: "tutor.failed", label: label("tutor.failed") },
      { at: "2026-11-28T21:20:00.000Z", code: "explorer.unreachable", label: label("explorer.unreachable") },
      { at: "2026-11-29T02:15:00.000Z", code: "tutor.reply", label: label("tutor.reply"), latencyMs: 1200 },
    ]);
    expect(Date.parse(r.checkedAt)).not.toBeNaN();
  });

  it("copies the glossary label word for word", async () => {
    stubDays({ "2026-11-28": () => body(fixture("ops-events-2026-11-28.json")), "2026-11-29": () => body(fixture("ops-events-empty.json")) });
    const r = await fetchAppEvents(input());
    expect(r.events!.find((e) => e.code === "explorer.unreachable")!.label).toBe(
      "The opening database couldn't be reached, so the bot used the engine",
    );
  });

  it("sends the bearer token and the day on GET /ops/events", async () => {
    const calls = stubDays({ "2026-11-28": () => feed("2026-11-28", []), "2026-11-29": () => feed("2026-11-29", []) });
    await fetchAppEvents(input());
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(new URL(c.url).pathname).toBe("/ops/events");
      expect(c.auth).toBe(`Bearer ${TOKEN}`);
    }
  });

  it("reads the feed at the configured path, not a fixed one (#49, K-2)", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (u: string | URL) => {
      const url = new URL(String(u));
      calls.push(url.toString());
      if (url.origin === "https://app.example" && url.pathname === "/api/v2/activity") return feed(url.searchParams.get("date") ?? "", []);
      throw new Error(`unexpected network call in test: ${url}`);
    });
    const r = await fetchAppEvents(input({ path: "/api/v2/activity" }));
    expect(r).toMatchObject({ events: [], unavailable: null });
    expect(calls.sort()).toEqual(["https://app.example/api/v2/activity?date=2026-11-28", "https://app.example/api/v2/activity?date=2026-11-29"]);
  });

  it("does not ask for a UTC day that is still in the future (it would answer 400)", async () => {
    const calls = stubDays({ "2026-11-28": () => body(fixture("ops-events-2026-11-28.json")) });
    const r = await fetchAppEvents(input({ now: new Date("2026-11-28T20:00:00Z") }));
    expect(calls.map((c) => new URL(c.url).searchParams.get("date"))).toEqual(["2026-11-28"]);
    expect(r.unavailable).toBeNull();
    expect(r.events!.map((e) => e.at)).toEqual(["2026-11-28T14:02:11.000Z", "2026-11-28T15:30:00.000Z", "2026-11-28T18:45:00.000Z", "2026-11-28T21:20:00.000Z"]);
  });

  it("asks for the previous UTC day when the zone is ahead of UTC (Asia/Tokyo)", async () => {
    const calls = stubDays({
      "2026-11-27": () => feed("2026-11-27", [
        { at: "2026-11-27T14:59:59.000Z", demo: false, code: "explorer.unreachable" },
        { at: "2026-11-27T15:00:00.000Z", demo: false, code: "explorer.unreachable" },
      ]),
      "2026-11-28": () => feed("2026-11-28", [
        { at: "2026-11-28T14:59:59.000Z", demo: false, code: "explorer.unreachable" },
        { at: "2026-11-28T15:00:00.000Z", demo: false, code: "explorer.unreachable" },
      ]),
    });
    const r = await fetchAppEvents(input({ timezone: "Asia/Tokyo" }));
    expect(calls.map((c) => new URL(c.url).searchParams.get("date")).sort()).toEqual(["2026-11-27", "2026-11-28"]);
    expect(r.events!.map((e) => e.at)).toEqual(["2026-11-27T15:00:00.000Z", "2026-11-28T14:59:59.000Z"]);
  });

  it("keeps the whole 25-hour local day when clocks fall back (America/Chicago, 2026-11-01)", async () => {
    stubDays({
      "2026-11-01": () => feed("2026-11-01", [
        { at: "2026-11-01T04:59:59.000Z", demo: false, code: "tutor.failed", category: "x" }, // Oct 31, 23:59:59 CDT
        { at: "2026-11-01T05:00:00.000Z", demo: false, code: "tutor.failed", category: "x" }, // Nov 1, 00:00 CDT
      ]),
      "2026-11-02": () => feed("2026-11-02", [
        { at: "2026-11-02T05:59:59.000Z", demo: false, code: "tutor.failed", category: "x" }, // Nov 1, 23:59:59 CST
        { at: "2026-11-02T06:00:00.000Z", demo: false, code: "tutor.failed", category: "x" }, // Nov 2, 00:00 CST
      ]),
    });
    const r = await fetchAppEvents(input({ date: "2026-11-01", now: new Date("2026-11-02T12:00:00Z") }));
    expect(r.events!.map((e) => e.at)).toEqual(["2026-11-01T05:00:00.000Z", "2026-11-02T05:59:59.000Z"]);
  });

  it("returns [] with no reason when the feed was read and nothing happened", async () => {
    stubDays({ "2026-11-28": () => body(fixture("ops-events-empty.json")), "2026-11-29": () => feed("2026-11-29", []) });
    const r = await fetchAppEvents(input());
    expect(r).toMatchObject({ events: [], unavailable: null, unworded: 0 });
  });

  it("returns [] when every event that day was a demo event (FR-28)", async () => {
    stubDays({
      "2026-11-28": () => feed("2026-11-28", [{ at: "2026-11-28T16:05:00.000Z", demo: true, code: "tutor.reply", latencyMs: 1 }]),
      "2026-11-29": () => feed("2026-11-29", []),
    });
    expect(await fetchAppEvents(input())).toMatchObject({ events: [], unavailable: null, unworded: 0 });
  });
});

describe("fetchAppEvents never shows a code as wording (P-1, P-7)", () => {
  it("leaves out and counts events whose code is unknown or whose label is empty", async () => {
    const g: Glossary = {
      requirements: [],
      events: [
        { code: "tutor.reply", label: "The tutor answered a question" },
        { code: "tutor.failed", label: "" },
      ],
    };
    stubDays({
      "2026-11-28": () => feed("2026-11-28", [
        { at: "2026-11-28T15:00:00.000Z", demo: false, code: "tutor.reply", latencyMs: 10 },
        { at: "2026-11-28T16:00:00.000Z", demo: false, code: "tutor.failed", category: "x" },
        { at: "2026-11-28T17:00:00.000Z", demo: false, code: "board.flipped" },
        { at: "2026-11-28T18:00:00.000Z", demo: true, code: "board.flipped" }, // demo: dropped, not counted
      ]),
      "2026-11-29": () => feed("2026-11-29", []),
    });
    const r = await fetchAppEvents(input({ glossary: g }));
    expect(r.events).toEqual([{ at: "2026-11-28T15:00:00.000Z", code: "tutor.reply", label: "The tutor answered a question", latencyMs: 10 }]);
    expect(r.unworded).toBe(2);
  });

  it("counts every event as unworded when the glossary has no events list", async () => {
    stubDays({ "2026-11-28": () => body(fixture("ops-events-2026-11-28.json")), "2026-11-29": () => feed("2026-11-29", []) });
    const r = await fetchAppEvents(input({ glossary: { requirements: [] } }));
    expect(r).toMatchObject({ events: [], unavailable: null, unworded: 4 });
  });

  it("links a deploy's commit only when it is a full 40-character lowercase sha", async () => {
    stubDays({
      "2026-11-28": () => feed("2026-11-28", [
        { at: "2026-11-28T15:00:00.000Z", demo: false, code: "deploy.live", commit: SHA },
        { at: "2026-11-28T16:00:00.000Z", demo: false, code: "deploy.live", commit: "b4284ad" },
        { at: "2026-11-28T17:00:00.000Z", demo: false, code: "deploy.live", commit: SHA.toUpperCase() },
      ]),
      "2026-11-29": () => feed("2026-11-29", []),
    });
    const r = await fetchAppEvents(input());
    expect(r.events).toEqual([
      { at: "2026-11-28T15:00:00.000Z", code: "deploy.live", label: label("deploy.live"), commit: SHA, commitUrl: `https://github.com/o/r/commit/${SHA}` },
      { at: "2026-11-28T16:00:00.000Z", code: "deploy.live", label: label("deploy.live"), commit: "b4284ad" },
      { at: "2026-11-28T17:00:00.000Z", code: "deploy.live", label: label("deploy.live"), commit: SHA.toUpperCase() },
    ]);
  });
});

describe("fetchAppEvents degrades honestly (P-2)", () => {
  const ok = () => feed("2026-11-29", []);
  const cases: Array<[string, Partial<AppEventsInput>, Record<string, () => Response | Promise<Response>>, string]> = [
    ["no app URL", { appUrl: null }, {}, "The app's address is not known, so its events could not be read."],
    ["no token", { token: undefined }, {}, "The app's event feed is not connected yet (no access token set)."],
    ["empty token", { token: "" }, {}, "The app's event feed is not connected yet (no access token set)."],
    ["404", {}, { "2026-11-28": () => body("{}", 404), "2026-11-29": ok }, "The app's event feed is switched off."],
    ["401", {}, { "2026-11-28": () => body("{}", 401), "2026-11-29": ok }, "The app did not accept the dashboard's access to its event feed."],
    ["500", {}, { "2026-11-28": () => body("{}", 500), "2026-11-29": ok }, "The app's event feed answered with an error (HTTP 500)."],
    ["network error", {}, { "2026-11-28": () => Promise.reject(new TypeError("fetch failed")), "2026-11-29": ok }, "The app's event feed could not be reached."],
    [
      "timeout",
      {},
      { "2026-11-28": () => Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError")), "2026-11-29": ok },
      "The app's event feed did not answer within 30 seconds.",
    ],
    ["bad JSON", {}, { "2026-11-28": () => body("<html>oops</html>"), "2026-11-29": ok }, "The app's event feed sent something the dashboard could not read."],
    [
      "version 2",
      {},
      { "2026-11-28": () => body(JSON.stringify({ version: 2, date: "2026-11-28", events: [] })), "2026-11-29": ok },
      "The app's event feed sent something the dashboard could not read.",
    ],
    [
      "no events array",
      {},
      { "2026-11-28": () => body(JSON.stringify({ version: 1, date: "2026-11-28" })), "2026-11-29": ok },
      "The app's event feed sent something the dashboard could not read.",
    ],
    [
      "an event without a time",
      {},
      { "2026-11-28": () => feed("2026-11-28", [{ demo: false, code: "tutor.reply", latencyMs: 3 }]), "2026-11-29": ok },
      "The app's event feed sent something the dashboard could not read.",
    ],
    [
      "second day fails",
      {},
      { "2026-11-28": () => body(fixture("ops-events-2026-11-28.json")), "2026-11-29": () => body("{}", 503) },
      "The app's event feed answered with an error (HTTP 503).",
    ],
  ];

  it.each(cases)("%s -> events null with its reason", async (_name, over, days, reason) => {
    const calls = stubDays(days);
    const r = await fetchAppEvents(input(over));
    expect(r.events).toBeNull();
    expect(r.unavailable).toBe(reason);
    expect(r.unworded).toBe(0);
    if (over.appUrl === null || !("token" in over ? over.token : TOKEN)) expect(calls).toHaveLength(0);
  });

  it("passes a 30 s timeout signal on every request", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    stubDays({ "2026-11-28": () => feed("2026-11-28", []), "2026-11-29": () => feed("2026-11-29", []) });
    await fetchAppEvents(input());
    expect(timeout).toHaveBeenCalledTimes(2);
    expect(timeout.mock.calls.every(([ms]) => ms === 30_000)).toBe(true);
  });

  it("does not throw on a timezone it doesn't know", async () => {
    stubDays({});
    const r = await fetchAppEvents(input({ timezone: "Mars/Olympus" }));
    expect(r.events).toBeNull();
    expect(r.unavailable).toBe("The dashboard's time zone is not known, so the app's events could not be matched to the day.");
  });
});

describe("fetchAppEvents fails closed on the demo flag (FR-28, P-2)", () => {
  const unreadable = "The app's event feed sent something the dashboard could not read.";
  const withDemo = (demo: unknown) => {
    const e: Record<string, unknown> = { at: "2026-11-28T15:00:00.000Z", code: "tutor.reply", latencyMs: 5 };
    if (demo !== undefined) e.demo = demo;
    return e;
  };

  it.each([
    ["missing", undefined],
    ['the string "true"', "true"],
    ["the number 1", 1],
    ["null", null],
  ])("demo %s -> events null, unreadable", async (_name, demo) => {
    stubDays({ "2026-11-28": () => feed("2026-11-28", [withDemo(demo)]), "2026-11-29": () => feed("2026-11-29", []) });
    const r = await fetchAppEvents(input());
    expect(r.events).toBeNull();
    expect(r.unavailable).toBe(unreadable);
  });

  it("demo false is listed and demo true is dropped", async () => {
    stubDays({
      "2026-11-28": () => feed("2026-11-28", [withDemo(false), { ...withDemo(true), at: "2026-11-28T16:00:00.000Z" }]),
      "2026-11-29": () => feed("2026-11-29", []),
    });
    const r = await fetchAppEvents(input());
    expect(r.unavailable).toBeNull();
    expect(r.events!.map((e) => e.at)).toEqual(["2026-11-28T15:00:00.000Z"]);
  });
});

describe("fetchAppEvents tolerates clock skew at the UTC day boundary (P-2)", () => {
  const day28 = () => body(fixture("ops-events-2026-11-28.json"));
  const bad = () => body(JSON.stringify({ error: "date is in the future" }), 400);

  it("reads the runner's today as empty when it answers 400 within 10 minutes of 00:00Z", async () => {
    const calls = stubDays({ "2026-11-28": day28, "2026-11-29": bad });
    const r = await fetchAppEvents(input({ now: new Date("2026-11-29T00:09:59Z") }));
    expect(calls).toHaveLength(2);
    expect(r.unavailable).toBeNull();
    expect(r.events!.map((e) => e.at)).toEqual(["2026-11-28T14:02:11.000Z", "2026-11-28T15:30:00.000Z", "2026-11-28T18:45:00.000Z", "2026-11-28T21:20:00.000Z"]);
  });

  it("keeps a 400 for the runner's today as an error once 10 minutes have passed", async () => {
    stubDays({ "2026-11-28": day28, "2026-11-29": bad });
    const r = await fetchAppEvents(input({ now: new Date("2026-11-29T00:10:00Z") }));
    expect(r.events).toBeNull();
    expect(r.unavailable).toBe("The app's event feed answered with an error (HTTP 400).");
  });

  it("keeps a 400 for an earlier day as an error, even just after 00:00Z", async () => {
    stubDays({ "2026-11-28": bad, "2026-11-29": () => feed("2026-11-29", []) });
    const r = await fetchAppEvents(input({ now: new Date("2026-11-29T00:05:00Z") }));
    expect(r.events).toBeNull();
    expect(r.unavailable).toBe("The app's event feed answered with an error (HTTP 400).");
  });
});

describe("fetchAppEvents never reveals the token (P-6)", () => {
  it("keeps the token out of every result and every log line, in success and in failure", async () => {
    const logged: string[] = [];
    for (const m of ["log", "warn", "error", "info", "debug"] as const) {
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
    }
    const echo = (status: number) => () => body(JSON.stringify({ error: `bad token ${TOKEN}` }), status);
    const results = [];
    for (const day28 of [
      () => body(fixture("ops-events-2026-11-28.json")),
      echo(401),
      echo(404),
      echo(500),
      () => body(`not json ${TOKEN}`),
      () => Promise.reject(new Error(`connect failed Bearer ${TOKEN}`)),
    ]) {
      stubDays({ "2026-11-28": day28, "2026-11-29": () => feed("2026-11-29", []) });
      results.push(await fetchAppEvents(input()));
    }
    expect(JSON.stringify(results)).not.toContain(TOKEN);
    expect(logged.join("\n")).not.toContain(TOKEN);
  });
});
