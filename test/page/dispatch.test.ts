/**
 * The server is the clock that starts the refresh on time (#33, O-1, D-1).
 * Stubbed fetch and injected timers and clock: no network, no real waiting. The token never
 * appears in a log line (P-6).
 */
import { describe, expect, it } from "vitest";
import { dispatchSlot, nextFireAt, startSlotClock } from "../../src/dispatch.ts";
import { buildApp } from "../../src/server.ts";
import { loadConfig, type DashboardConfig } from "../../src/config.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TOKEN = "test-only-dispatch-token-xyz";
const REPO = "daveharmswebdev/chess-tutor-dashboard";
const TZ = "America/Chicago";
const TIMES = ["07:00", "16:00", "17:00"];

const iso = (d: Date) => d.toISOString();
/** The repo's own config with its dashboard settings changed (#48). */
const withDashboard = (d: Partial<DashboardConfig["dashboard"]>): DashboardConfig => {
  const c = loadConfig();
  return { ...c, dashboard: { ...c.dashboard, ...d } };
};

describe("nextFireAt", () => {
  // 2026-11-28 is CST (UTC-6): 07:02 local = 13:02Z, 16:02 = 22:02Z, 17:02 = 23:02Z.
  it("in the early morning picks today's 07:02", () => {
    expect(iso(nextFireAt(new Date("2026-11-28T10:00:00Z"), TIMES, TZ))).toBe("2026-11-28T13:02:00.000Z");
  });
  it("between slots picks the next one", () => {
    expect(iso(nextFireAt(new Date("2026-11-28T15:22:00Z"), TIMES, TZ))).toBe("2026-11-28T22:02:00.000Z");
    expect(iso(nextFireAt(new Date("2026-11-28T22:02:00Z"), TIMES, TZ))).toBe("2026-11-28T23:02:00.000Z");
  });
  it("is strictly after now", () => {
    expect(iso(nextFireAt(new Date("2026-11-28T13:02:00Z"), TIMES, TZ))).toBe("2026-11-28T22:02:00.000Z");
  });
  it("after the last slot picks the next day's 07:02", () => {
    expect(iso(nextFireAt(new Date("2026-11-28T23:30:00Z"), TIMES, TZ))).toBe("2026-11-29T13:02:00.000Z");
    // 23:50 local on the 28th is already the 29th in UTC.
    expect(iso(nextFireAt(new Date("2026-11-29T05:50:00Z"), TIMES, TZ))).toBe("2026-11-29T13:02:00.000Z");
  });
  it("does not depend on the order of times", () => {
    expect(iso(nextFireAt(new Date("2026-11-28T15:22:00Z"), ["17:00", "07:00", "16:00"], TZ))).toBe("2026-11-28T22:02:00.000Z");
  });
  it("crosses the spring change (2026-03-08) with the new offset", () => {
    // Evening of 03-07 (CST, UTC-6) -> 07:02 CDT (UTC-5) on 03-08.
    expect(iso(nextFireAt(new Date("2026-03-08T00:00:00Z"), TIMES, TZ))).toBe("2026-03-08T12:02:00.000Z");
    expect(iso(nextFireAt(new Date("2026-03-07T12:00:00Z"), TIMES, TZ))).toBe("2026-03-07T13:02:00.000Z");
  });
  it("crosses the autumn change (2026-11-01) with the new offset", () => {
    // Evening of 10-31 (CDT, UTC-5) -> 07:02 CST (UTC-6) on 11-01.
    expect(iso(nextFireAt(new Date("2026-11-01T00:00:00Z"), TIMES, TZ))).toBe("2026-11-01T13:02:00.000Z");
    expect(iso(nextFireAt(new Date("2026-10-31T11:00:00Z"), TIMES, TZ))).toBe("2026-10-31T12:02:00.000Z");
  });
  it("skips a time that does not exist that day (02:30 on 2026-03-08)", () => {
    // 02:30 local on 03-07 = 08:30Z; on 03-08 it does not exist; 03-09 is CDT: 07:30Z (+2 min).
    expect(iso(nextFireAt(new Date("2026-03-07T09:00:00Z"), ["02:30"], TZ))).toBe("2026-03-09T07:32:00.000Z");
  });
  it("fires once for a time that happens twice (01:30 on 2026-11-01), at the first", () => {
    // 01:30 CDT = 06:30Z, the first of the two; the next after that is 11-02 01:30 CST = 07:30Z.
    expect(iso(nextFireAt(new Date("2026-11-01T05:00:00Z"), ["01:30"], TZ))).toBe("2026-11-01T06:32:00.000Z");
    expect(iso(nextFireAt(new Date("2026-11-01T06:32:00Z"), ["01:30"], TZ))).toBe("2026-11-02T07:32:00.000Z");
  });
  it("throws on an unknown zone or a malformed time", () => {
    expect(() => nextFireAt(new Date(), TIMES, "Mars/Olympus")).toThrow();
    expect(() => nextFireAt(new Date(), ["7am"], TZ)).toThrow();
    expect(() => nextFireAt(new Date(), [], TZ)).toThrow();
  });
});

type Call = { url: string; init: RequestInit };
function stubFetch(responder: (url: string) => Response | Error): { fetch: typeof globalThis.fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith(`https://api.github.com/repos/${REPO}/actions/workflows/`)) throw new Error(`Unexpected URL in test: ${url}`);
    calls.push({ url, init: init ?? {} });
    const r = responder(url);
    if (r instanceof Error) throw r;
    return r;
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}
const noContent = () => new Response(null, { status: 204 });

describe("dispatchSlot", () => {
  it("sends exactly two POSTs with the right URL, body and headers; 204 is ok", async () => {
    const { fetch, calls } = stubFetch(noContent);
    const lines: string[] = [];
    await dispatchSlot({ token: TOKEN, repo: REPO, ref: "main", fetch, log: (l) => lines.push(l) });
    expect(calls.map((c) => c.url)).toEqual([
      `https://api.github.com/repos/${REPO}/actions/workflows/snapshot.yml/dispatches`,
      `https://api.github.com/repos/${REPO}/actions/workflows/demo.yml/dispatches`,
    ]);
    for (const c of calls) {
      expect(c.init.method).toBe("POST");
      expect(JSON.parse(String(c.init.body))).toEqual({ ref: "main", inputs: { slot: "true" } });
      const h = new Headers(c.init.headers);
      expect(h.get("authorization")).toBe(`Bearer ${TOKEN}`);
      expect(h.get("accept")).toBe("application/vnd.github+json");
      expect(h.get("x-github-api-version")).toBe("2022-11-28");
      expect(h.get("content-type")).toBe("application/json");
      expect(c.init.signal).toBeInstanceOf(AbortSignal);
    }
    expect(lines).toEqual(["Slot dispatch snapshot.yml: ok", "Slot dispatch demo.yml: ok"]);
  });

  for (const status of [401, 404, 422]) {
    it(`logs HTTP ${status} plainly and still sends the other workflow`, async () => {
      const { fetch, calls } = stubFetch((url) =>
        url.includes("/snapshot.yml/") ? new Response(`{"message":"bad ${TOKEN}"}`, { status }) : noContent(),
      );
      const lines: string[] = [];
      await expect(dispatchSlot({ token: TOKEN, repo: REPO, ref: "main", fetch, log: (l) => lines.push(l) })).resolves.toBeUndefined();
      expect(calls).toHaveLength(2);
      expect(lines).toEqual([`Slot dispatch snapshot.yml: failed, HTTP ${status}`, "Slot dispatch demo.yml: ok"]);
      for (const l of lines) expect(l).not.toContain(TOKEN);
    });
  }

  it("logs a network error plainly, without its message, and still sends the other workflow", async () => {
    const err = new TypeError(`fetch failed for Bearer ${TOKEN}`, { cause: Object.assign(new Error("x"), { code: "ECONNRESET" }) });
    const { fetch, calls } = stubFetch((url) => (url.includes("/snapshot.yml/") ? err : noContent()));
    const lines: string[] = [];
    await dispatchSlot({ token: TOKEN, repo: REPO, ref: "main", fetch, log: (l) => lines.push(l) });
    expect(calls).toHaveLength(2);
    expect(lines).toEqual(["Slot dispatch snapshot.yml: failed, network error (TypeError, ECONNRESET)", "Slot dispatch demo.yml: ok"]);
    for (const l of lines) expect(l).not.toContain(TOKEN);
  });

  it("logs a timeout plainly when both fail, and never throws", async () => {
    const { fetch, calls } = stubFetch(() => new DOMException("The operation was aborted due to timeout", "TimeoutError"));
    const lines: string[] = [];
    await dispatchSlot({ token: TOKEN, repo: REPO, ref: "main", fetch, log: (l) => lines.push(l) });
    expect(calls).toHaveLength(2);
    expect(lines).toEqual([
      "Slot dispatch snapshot.yml: failed, network error (TimeoutError)",
      "Slot dispatch demo.yml: failed, network error (TimeoutError)",
    ]);
  });

  it("survives a log function that throws", async () => {
    const { fetch, calls } = stubFetch(noContent);
    await expect(dispatchSlot({ token: TOKEN, repo: REPO, ref: "main", fetch, log: () => { throw new Error("log broke"); } })).resolves.toBeUndefined();
    expect(calls).toHaveLength(2);
  });
});

/** A fake setTimeout that records timers and runs them on demand. */
function fakeTimers() {
  const timers: { fn: () => void; ms: number; unrefd: boolean; cleared: boolean }[] = [];
  const setTimeout = ((fn: () => void, ms: number) => {
    const t = { fn, ms, unrefd: false, cleared: false };
    timers.push(t);
    return { unref() { t.unrefd = true; return this; }, _t: t };
  }) as unknown as typeof globalThis.setTimeout;
  const clearTimeout = ((h: { _t?: { cleared: boolean } }) => { if (h?._t) h._t.cleared = true; }) as unknown as typeof globalThis.clearTimeout;
  return { timers, setTimeout, clearTimeout };
}
const flush = () => new Promise((r) => globalThis.setTimeout(r, 0));

describe("startSlotClock", () => {
  it("with no token logs the off line once and sets no timer", () => {
    for (const value of [undefined, ""]) {
      const { timers, setTimeout } = fakeTimers();
      const { fetch, calls } = stubFetch(noContent);
      const lines: string[] = [];
      const clock = startSlotClock({ env: { GH_DISPATCH_TOKEN: value }, log: (l) => lines.push(l), fetch, setTimeout, now: () => new Date("2026-11-28T15:00:00Z") });
      expect(lines).toEqual(["Slot dispatch off: GH_DISPATCH_TOKEN is not set; GitHub's own schedule still runs."]);
      expect(timers).toHaveLength(0);
      expect(calls).toHaveLength(0);
      expect(clock.running).toBe(false);
    }
  });

  it("with a token sets an unref'd 60 s catch-up, dispatches, then schedules the next slot", async () => {
    const { timers, setTimeout } = fakeTimers();
    const { fetch, calls } = stubFetch(noContent);
    const lines: string[] = [];
    let t = new Date("2026-11-28T15:22:00Z");
    const clock = startSlotClock({ env: { GH_DISPATCH_TOKEN: TOKEN }, log: (l) => lines.push(l), fetch, setTimeout, now: () => t });
    expect(clock.running).toBe(true);
    expect(timers).toHaveLength(1);
    expect(timers[0]).toMatchObject({ ms: 60_000, unrefd: true });
    expect(calls).toHaveLength(0);

    t = new Date("2026-11-28T15:23:00Z");
    timers[0].fn();
    await flush();
    expect(calls.map((c) => c.url.split("/").at(-2))).toEqual(["snapshot.yml", "demo.yml"]);
    expect(calls[0].url).toContain(`/repos/${REPO}/`);
    // Next slot: 16:02 CST = 22:02Z, 6h39m after 15:23Z.
    expect(timers).toHaveLength(2);
    expect(timers[1]).toMatchObject({ ms: (6 * 60 + 39) * 60_000, unrefd: true });

    // That slot fires and the one after (17:02 = 23:02Z) is scheduled.
    t = new Date("2026-11-28T22:02:00Z");
    timers[1].fn();
    await flush();
    expect(calls).toHaveLength(4);
    expect(timers).toHaveLength(3);
    expect(timers[2].ms).toBe(60 * 60_000);
    expect(lines.some((l) => l.includes("2026-11-28T22:02:00.000Z"))).toBe(true);
    for (const l of lines) expect(l).not.toContain(TOKEN);
    clock.stop();
  });

  it("a timer that fires a moment early does not dispatch the same slot twice", async () => {
    const { timers, setTimeout } = fakeTimers();
    const { fetch } = stubFetch(noContent);
    let t = new Date("2026-11-28T15:22:00Z");
    startSlotClock({ env: { GH_DISPATCH_TOKEN: TOKEN }, log: () => {}, fetch, setTimeout, now: () => t });
    t = new Date("2026-11-28T15:23:00Z");
    timers[0].fn();
    await flush();
    t = new Date("2026-11-28T22:01:59.990Z");
    timers[1].fn();
    await flush();
    // Scheduled from 22:02 (the slot it was set for), so the next is 23:02, not 22:02 again.
    expect(timers[2].ms).toBe(60 * 60_000 + 10);
  });

  it("uses the config's dashboard repo and time zone, and DISPATCH_TIMES when set", async () => {
    const { timers, setTimeout } = fakeTimers();
    const calls: string[] = [];
    const fetch = (async (input: string | URL | Request) => { calls.push(String(input)); return noContent(); }) as typeof globalThis.fetch;
    let t = new Date("2026-11-28T15:22:00Z");
    startSlotClock({
      env: { GH_DISPATCH_TOKEN: TOKEN, DISPATCH_TIMES: "10:00" },
      config: withDashboard({ repo: "someone/other-repo", timezone: "UTC" }),
      log: () => {}, fetch, setTimeout, now: () => t,
    });
    t = new Date("2026-11-28T15:23:00Z");
    timers[0].fn();
    await flush();
    expect(calls[0]).toBe("https://api.github.com/repos/someone/other-repo/actions/workflows/snapshot.yml/dispatches");
    // Next 10:02 UTC on the 29th.
    expect(timers[1].ms).toBe(new Date("2026-11-29T10:02:00Z").getTime() - t.getTime());
  });

  // The env no longer names the repo or zone (#48): setting them changes nothing.
  it("ignores DASHBOARD_REPO and DASHBOARD_TZ in the environment", async () => {
    const { timers, setTimeout } = fakeTimers();
    const { fetch, calls } = stubFetch(noContent);
    let t = new Date("2026-11-28T15:22:00Z");
    startSlotClock({ env: { GH_DISPATCH_TOKEN: TOKEN, DASHBOARD_REPO: "someone/other-repo", DASHBOARD_TZ: "UTC" }, log: () => {}, fetch, setTimeout, now: () => t });
    t = new Date("2026-11-28T15:23:00Z");
    timers[0].fn();
    await flush();
    expect(calls[0].url).toContain(`/repos/${REPO}/`);
    expect(timers[1].ms).toBe(new Date("2026-11-28T22:02:00Z").getTime() - t.getTime());
  });

  for (const [name, env, config, reason] of [
    ["malformed DISPATCH_TIMES", { DISPATCH_TIMES: "07:00 25:00" }, undefined, /DISPATCH_TIMES/],
    ["empty DISPATCH_TIMES", { DISPATCH_TIMES: "   " }, undefined, /DISPATCH_TIMES/],
    ["unknown dashboard.timezone", {}, withDashboard({ timezone: "Mars/Olympus" }), /dashboard\.timezone/],
    ["malformed dashboard.repo", {}, withDashboard({ repo: "../../etc" }), /dashboard\.repo/],
  ] as const) {
    it(`with ${name} logs the reason and stays off`, () => {
      const { timers, setTimeout } = fakeTimers();
      const { fetch, calls } = stubFetch(noContent);
      const lines: string[] = [];
      const clock = startSlotClock({ env: { GH_DISPATCH_TOKEN: TOKEN, ...env }, config, log: (l) => lines.push(l), fetch, setTimeout, now: () => new Date() });
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/^Slot dispatch off: /);
      expect(lines[0]).toMatch(reason);
      expect(lines[0]).not.toContain(TOKEN);
      expect(timers).toHaveLength(0);
      expect(calls).toHaveLength(0);
      expect(clock.running).toBe(false);
    });
  }

  it("stop() clears the pending timer", () => {
    const { timers, setTimeout, clearTimeout } = fakeTimers();
    const { fetch } = stubFetch(noContent);
    const clock = startSlotClock({ env: { GH_DISPATCH_TOKEN: TOKEN }, log: () => {}, fetch, setTimeout, clearTimeout, now: () => new Date() });
    clock.stop();
    expect(timers[0].cleared).toBe(true);
  });
});

describe("buildApp", () => {
  it("never starts the clock or dispatches, even with a token in the environment", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dashboard-dispatch-"));
    const before = process.env.GH_DISPATCH_TOKEN;
    process.env.GH_DISPATCH_TOKEN = TOKEN;
    const calls: string[] = [];
    const fetch = (async (input: string | URL | Request) => { calls.push(String(input)); return noContent(); }) as typeof globalThis.fetch;
    const out: string[] = [];
    try {
      const app = await buildApp({ password: "pw", snapshotsDir: dir, fetch, logger: { level: "info", stream: { write: (m) => out.push(m) } } });
      await app.inject({ method: "GET", url: "/healthz" });
      await app.close();
    } finally {
      if (before === undefined) delete process.env.GH_DISPATCH_TOKEN; else process.env.GH_DISPATCH_TOKEN = before;
      rmSync(dir, { recursive: true, force: true });
    }
    expect(calls).toEqual([]);
    expect(out.join("")).not.toContain("Slot dispatch");
    expect(out.join("")).not.toContain(TOKEN);
  });
});
