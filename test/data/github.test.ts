import { afterEach, describe, expect, it, vi } from "vitest";
import { gitHub } from "../../src/fetch/github.ts";

/**
 * The GitHub client rides out transient failures (#60, P-2, O-1): it retries network errors, timeouts,
 * 5xx, 429 and rate-limit 403s with bounded waits, and fails at once on permanent errors.
 * fetch is stubbed with a queue of responses; any call past the queue or to another host rejects (P-6).
 */

const TOKEN = "test-secret-token-60";
const env = { GH_TOKEN: TOKEN };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

type Step = Response | Error | (() => Response | Promise<Response>);

function queue(steps: Step[], host = "https://api.github.com/") {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const url = String(input);
    if (!url.startsWith(host)) throw new Error(`unexpected network call in test: ${url}`);
    calls.push(url);
    const step = steps.shift();
    if (step === undefined) throw new Error(`unexpected extra call in test: ${url}`);
    if (step instanceof Error) throw step;
    return typeof step === "function" ? step() : step;
  });
  return calls;
}

function client(nowMs = 1_800_000_000_000) {
  const waits: number[] = [];
  const gh = gitHub(env, "test-agent", { sleep: async (ms) => void waits.push(ms), now: () => nowMs });
  return { gh, waits };
}

const timeoutError = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("rest() retries transient failures (#60)", () => {
  it("(a) a 502 then a 200 returns the data with 2 fetch calls", async () => {
    const calls = queue([json({ message: "bad gateway" }, 502), json({ ok: 1 })]);
    const { gh, waits } = client();
    expect(await gh.rest("/repos/o/r")).toEqual({ ok: 1 });
    expect(calls).toHaveLength(2);
    expect(waits).toHaveLength(1);
  });

  it("(b) a network error twice then success", async () => {
    const calls = queue([new TypeError("fetch failed"), new TypeError("fetch failed"), json({ ok: 2 })]);
    const { gh, waits } = client();
    expect(await gh.rest("/repos/o/r")).toEqual({ ok: 2 });
    expect(calls).toHaveLength(3);
    expect(waits).toHaveLength(2);
    // Growing waits.
    expect(waits[1]!).toBeGreaterThan(waits[0]!);
  });

  it("(c) a TimeoutError then success", async () => {
    const calls = queue([timeoutError(), json({ ok: 3 })]);
    const { gh } = client();
    expect(await gh.rest("/repos/o/r")).toEqual({ ok: 3 });
    expect(calls).toHaveLength(2);
  });

  it("(d) 429 with retry-after: 3 waits 3000 ms", async () => {
    queue([json({ message: "slow down" }, 429, { "retry-after": "3" }), json({ ok: 4 })]);
    const { gh, waits } = client();
    expect(await gh.rest("/repos/o/r")).toEqual({ ok: 4 });
    expect(waits).toEqual([3000]);
  });

  it("(d') a secondary rate-limit 403 with retry-after is retried", async () => {
    queue([json({ message: "secondary rate limit" }, 403, { "retry-after": "5" }), json({ ok: 5 })]);
    const { gh, waits } = client();
    expect(await gh.rest("/repos/o/r")).toEqual({ ok: 5 });
    expect(waits).toEqual([5000]);
  });

  it("(e) 403 with x-ratelimit-remaining: 0 waits until x-ratelimit-reset", async () => {
    const now = 1_800_000_000_000;
    const reset = now / 1000 + 20;
    queue([json({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) }), json({ ok: 6 })]);
    const { gh, waits } = client(now);
    expect(await gh.rest("/repos/o/r")).toEqual({ ok: 6 });
    expect(waits).toEqual([20_000]);
  });

  it("(f) a wait beyond the 60 s cap throws without waiting", async () => {
    const calls = queue([json({ message: "slow down" }, 429, { "retry-after": "120" })]);
    const { gh, waits } = client();
    const err = await gh.rest("/repos/o/r").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("/repos/o/r");
    expect((err as Error).message).toContain("429");
    expect(waits).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it("(f') a rate-limit reset beyond the cap throws without waiting", async () => {
    const now = 1_800_000_000_000;
    queue([json({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(now / 1000 + 3600) })]);
    const { gh, waits } = client(now);
    await expect(gh.rest("/repos/o/r")).rejects.toThrow(/403/);
    expect(waits).toEqual([]);
  });

  it("(g) 4 consecutive 503s throw after exactly 4 attempts, naming the path and the attempt count", async () => {
    const calls = queue([1, 2, 3, 4].map(() => json({ message: "unavailable" }, 503)));
    const { gh, waits } = client();
    const err = await gh.rest("/repos/o/r/pulls").catch((e: unknown) => e);
    expect(calls).toHaveLength(4);
    expect(waits).toHaveLength(3);
    const msg = (err as Error).message;
    expect(msg).toContain("GitHub /repos/o/r/pulls: 503");
    expect(msg).toContain("unavailable");
    expect(msg).toMatch(/after 4 attempts/);
  });

  it("(g') network errors on every attempt throw after 4 attempts", async () => {
    const calls = queue([1, 2, 3, 4].map(() => new TypeError("fetch failed")));
    const { gh } = client();
    await expect(gh.rest("/repos/o/r")).rejects.toThrow(/after 4 attempts/);
    expect(calls).toHaveLength(4);
  });

  it.each([
    [401, {}],
    [404, {}],
    [422, {}],
    [400, {}],
    [403, {}],
    [403, { "x-ratelimit-remaining": "4999" }],
  ] as const)("(h) %i %o throws after exactly 1 attempt", async (status, headers) => {
    const calls = queue([json({ message: "permanent" }, status, headers)]);
    const { gh, waits } = client();
    const err = await gh.rest("/repos/o/r").catch((e: unknown) => e);
    expect((err as Error).message).toBe(`GitHub /repos/o/r: ${status} {"message":"permanent"}`);
    expect(calls).toHaveLength(1);
    expect(waits).toEqual([]);
  });
});

describe("graphql() retries transient failures (#60)", () => {
  const ok = { data: { viewer: { login: "x" } } };

  it("(i) a 502 with an HTML body then success", async () => {
    const calls = queue([new Response("<html>Bad gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } }), json(ok)]);
    const { gh } = client();
    expect(await gh.graphql("query { viewer { login } }", {})).toEqual(ok.data);
    expect(calls).toHaveLength(2);
  });

  it("(i) a RATE_LIMITED errors body then success", async () => {
    const calls = queue([json({ errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] }), json(ok)]);
    const { gh, waits } = client();
    expect(await gh.graphql("query { viewer { login } }", {})).toEqual(ok.data);
    expect(calls).toHaveLength(2);
    expect(waits).toHaveLength(1);
  });

  it("(i) a non-rate-limit errors body fails after 1 attempt", async () => {
    const errors = [{ type: "NOT_FOUND", message: "Could not resolve to a User" }];
    const calls = queue([json({ errors })]);
    const { gh } = client();
    const err = await gh.graphql("query { viewer { login } }", {}).catch((e: unknown) => e);
    expect((err as Error).message).toBe(`GitHub GraphQL: 200 ${JSON.stringify(errors)}`);
    expect(calls).toHaveLength(1);
  });

  it("(i) a 401 fails after 1 attempt", async () => {
    const calls = queue([json({ message: "Bad credentials" }, 401)]);
    const { gh } = client();
    await expect(gh.graphql("query { viewer { login } }", {})).rejects.toThrow(/GitHub GraphQL: 401/);
    expect(calls).toHaveLength(1);
  });

  it("(i) 4 consecutive 502s with HTML throw after 4 attempts", async () => {
    const calls = queue([1, 2, 3, 4].map(() => new Response("<html>Bad gateway</html>", { status: 502 })));
    const { gh } = client();
    const err = await gh.graphql("query { viewer { login } }", {}).catch((e: unknown) => e);
    expect((err as Error).message).toMatch(/GitHub GraphQL: 502/);
    expect((err as Error).message).toMatch(/after 4 attempts/);
    expect(calls).toHaveLength(4);
  });
});

describe("restAll() (#60)", () => {
  const page = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: from + i }));

  it("(j) still pages until a short page", async () => {
    const calls = queue([json(page(100)), json(page(5, 100))]);
    const { gh } = client();
    const all = await gh.restAll<{ id: number }>("/repos/o/r/pulls?state=all");
    expect(all).toHaveLength(105);
    expect(calls).toEqual([
      "https://api.github.com/repos/o/r/pulls?state=all&per_page=100&page=1",
      "https://api.github.com/repos/o/r/pulls?state=all&per_page=100&page=2",
    ]);
  });

  it("(j) retries a transient failure on page 2", async () => {
    const calls = queue([json(page(100)), json({ message: "oops" }, 500), json(page(1, 100))]);
    const { gh } = client();
    const all = await gh.restAll<{ id: number }>("/repos/o/r/issues");
    expect(all).toHaveLength(101);
    expect(calls).toHaveLength(3);
    expect(calls[1]).toBe(calls[2]);
    expect(calls[2]).toContain("page=2");
  });
});

describe("no error leaks the token (P-6)", () => {
  it("(k) not after retries, not on a permanent failure, not on a network error", async () => {
    const errs: unknown[] = [];
    const { gh } = client();
    queue([1, 2, 3, 4].map(() => json({ message: "unavailable" }, 503)));
    errs.push(await gh.rest("/a").catch((e: unknown) => e));
    queue([json({ message: "Bad credentials" }, 401)]);
    errs.push(await gh.rest("/b").catch((e: unknown) => e));
    queue([1, 2, 3, 4].map(() => new TypeError("fetch failed")));
    errs.push(await gh.rest("/c").catch((e: unknown) => e));
    queue([1, 2, 3, 4].map(() => new Response("<html>x</html>", { status: 502 })));
    errs.push(await gh.graphql("query { x }", {}).catch((e: unknown) => e));
    expect(errs).toHaveLength(4);
    for (const e of errs) {
      expect(e).toBeInstanceOf(Error);
      expect((e as Error).message).not.toContain(TOKEN);
      expect(String((e as Error).stack)).not.toContain(TOKEN);
    }
  });
});
