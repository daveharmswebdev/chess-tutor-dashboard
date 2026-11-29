/**
 * A whole snapshot built from recorded responses (#47, O-4): the JSON parity check deferred from #45.
 * GitHub PRs, runs and board are recorded from the public chess-tutor repo (fields the fetchers read,
 * user data dropped); Render and health are rebuilt from the committed snapshot of 2026-11-29; the
 * event feed is the existing ops-events fixture. A stubbed fetch rejects any URL it doesn't expect (P-6).
 */
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSnapshot, type BuildSnapshotInput } from "../../src/fetch/build-snapshot.ts";
import type { Snapshot } from "../../src/types.ts";
import { DEFAULT_CONFIG_PATH, loadConfig } from "../../src/config.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const GOLDEN = new URL("./fixtures/snapshot-golden.json", import.meta.url);
const NOW = new Date("2026-11-29T13:02:25.538Z");

const ENV = {
  GH_TOKEN: "test-gh-token",
  RENDER_API_KEY: "test-render-key",
  OPS_STATS_TOKEN: "test-ops-token",
  APP_URL: "",
  GITHUB_RUN_ID: "46265311889",
  GITHUB_REPOSITORY: "daveharmswebdev/chess-tutor-dashboard",
  GITHUB_SERVER_URL: "https://github.com",
};
const SECRETS = [ENV.GH_TOKEN, ENV.RENDER_API_KEY, ENV.OPS_STATS_TOKEN];

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}
type Route = (call: Call) => Response;
const json = (text: string, status = 200) => new Response(text, { status, headers: { "Content-Type": "application/json" } });

/** Stubs fetch with exact-URL routes; any other URL rejects, so nothing reaches the network (P-6). */
function stubFetch(routes: Record<string, Route>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const call: Call = {
      url,
      method: init?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
    };
    calls.push(call);
    const route = routes[url];
    if (!route) throw new Error(`unexpected network call in test: ${url}`);
    return route(call);
  });
  return calls;
}

const CHESS = {
  pulls: "https://api.github.com/repos/daveharmswebdev/chess-tutor/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=100&page=1",
  graphql: "https://api.github.com/graphql",
  runs: "https://api.github.com/repos/daveharmswebdev/chess-tutor/actions/runs?branch=main&status=completed&per_page=10",
  services: "https://api.render.com/v1/services?name=chess-tutor&limit=1",
  deploys: "https://api.render.com/v1/services/srv-fixture-chess-tutor/deploys?limit=1",
  health: "https://chess-tutor-hyb9.onrender.com/api/health",
  events: "https://chess-tutor-hyb9.onrender.com/ops/events?date=2026-11-29",
};

const recorded = (): Record<string, Route> => ({
  [CHESS.pulls]: () => json(fixture("github-pulls.json")),
  [CHESS.graphql]: () => json(fixture("github-board.json")),
  [CHESS.runs]: () => json(fixture("github-runs.json")),
  [CHESS.services]: () => json(fixture("render-services.json")),
  [CHESS.deploys]: () => json(fixture("render-deploys.json")),
  [CHESS.health]: () => json(fixture("health.json")),
  [CHESS.events]: () => json(fixture("ops-events-2026-11-29.json")),
});

let root: string;
const warnings: string[] = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "build-snapshot-"));
  // Frozen copies (taken at 4f33dfb): the repo's own glossary changes with every mirror commit (#21),
  // and the golden must change only when the code does.
  copyFileSync(new URL("./fixtures/glossary-golden.json", import.meta.url), join(root, "glossary.json"));
  copyFileSync(new URL("./fixtures/glossary-source-golden.json", import.meta.url), join(root, "glossary.source.json"));
  warnings.length = 0;
  // A fixed clock for generatedAt and every checkedAt; performance too, so health's ms is 0.
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

function build(over: Partial<BuildSnapshotInput> = {}): Promise<Snapshot> {
  return buildSnapshot({ config: loadConfig(DEFAULT_CONFIG_PATH), env: ENV, now: NOW, root: `${root}/`, warn: (m) => warnings.push(m), ...over });
}
const text = (s: Snapshot) => JSON.stringify(s, null, 2) + "\n";

describe("buildSnapshot: chess-tutor from recorded responses (#47, O-4)", () => {
  it("matches the golden snapshot byte for byte", async () => {
    const calls = stubFetch(recorded());
    const snapshot = await build();
    if (process.env.WRITE_GOLDEN === "1") writeFileSync(GOLDEN, text(snapshot));
    expect(text(snapshot)).toBe(readFileSync(GOLDEN, "utf8"));
    expect(new Set(calls.map((c) => c.url))).toEqual(new Set(Object.values(CHESS)));
    expect(warnings).toEqual([]);
  });

  it("queries chess-tutor's board and never puts a token anywhere but a request header (P-6)", async () => {
    const calls = stubFetch(recorded());
    const snapshot = await build();
    const board = calls.find((c) => c.url === CHESS.graphql)!;
    expect(board.body).toMatchObject({ variables: { login: "daveharmswebdev", number: 5 } });
    expect(calls.find((c) => c.url === CHESS.pulls)!.headers["user-agent"]).toBe("chess-tutor-dashboard");
    for (const secret of SECRETS) {
      expect(text(snapshot)).not.toContain(secret);
      expect(warnings.join("\n")).not.toContain(secret);
    }
  });

  it("builds from empty answers: no PRs, an empty board, no CI runs, no deploys, no events", async () => {
    const emptyBoard = JSON.stringify({ data: { user: { projectV2: { url: "https://github.com/users/daveharmswebdev/projects/5", items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } } } });
    stubFetch({
      ...recorded(),
      [CHESS.pulls]: () => json("[]"),
      [CHESS.graphql]: () => json(emptyBoard),
      [CHESS.runs]: () => json(JSON.stringify({ workflow_runs: [] })),
      [CHESS.deploys]: () => json("[]"),
      [CHESS.events]: () => json(fixture("ops-events-empty.json")),
    });
    const s = await build();
    expect([s.digest.shippedToday, s.digest.shippedThisWeek, s.digest.needsYou, s.digest.inProgress, s.digest.upNext]).toEqual([[], [], [], [], []]);
    expect(s.progress.shipped).toBe(0);
    expect(s.status.ci).toBeNull();
    expect(s.status.deploy).toBeNull();
    expect(s.status.deployUnavailable).toBeNull();
    expect(s.appEvents).toMatchObject({ events: [], unavailable: null });
  });

  it("still builds when Render, health and the event feed fail, with plain reasons (P-2)", async () => {
    stubFetch({
      ...recorded(),
      [CHESS.services]: () => json('{"message":"unauthorized"}', 401),
      [CHESS.runs]: () => json('{"message":"boom"}', 500),
    });
    const s = await build({ env: { ...ENV, APP_URL: "https://chess-tutor-hyb9.onrender.com" } });
    expect(s.status.deploy).toBeNull();
    expect(s.status.deployUnavailable).toMatch(/^Render could not be reached/);
    expect(s.status.ci).toBeNull();
    expect(s.status.health).toMatchObject({ ok: true, httpStatus: 200 });

    stubFetch({
      ...recorded(),
      [CHESS.health]: () => json("down", 503),
      [CHESS.events]: () => json("{}", 401),
    });
    const t = await build({ env: { ...ENV, RENDER_API_KEY: "", APP_URL: "https://chess-tutor-hyb9.onrender.com" } });
    expect(t.status.deployUnavailable).toBe("Render connection not set up yet");
    expect(t.status.health).toMatchObject({ ok: false, httpStatus: 503 });
    expect(t.appEvents).toMatchObject({ events: null, unavailable: "The app did not accept the dashboard's access to its event feed." });
    expect(warnings).toContain("Warning: app events unavailable: The app did not accept the dashboard's access to its event feed.");
  });

  it("fails loudly when GitHub refuses, without the token in the message (P-6)", async () => {
    stubFetch({ ...recorded(), [CHESS.pulls]: () => json('{"message":"Bad credentials"}', 401) });
    const err = await build().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain(ENV.GH_TOKEN);
  });

  it("ignores the old env overrides: the config decides (#47, K-1)", async () => {
    stubFetch(recorded());
    const old = { TARGET_REPO: "x/y", PROJECT_NUMBER: "9", DASHBOARD_TZ: "UTC", RENDER_SERVICE_NAME: "nope", CI_WORKFLOW_NAME: "Nope" };
    const snapshot = await build({ env: { ...ENV, ...old } });
    expect(text(snapshot)).toBe(readFileSync(GOLDEN, "utf8"));
  });
});

// ---------------------------------------------------------------- another project's config (#47, K-2)

const MTIB_CONFIG = fileURLToPath(new URL("../fixtures/config/my-team-is-better.json", import.meta.url));
const MTIB_APP = "https://mtib.example";
const MTIB = {
  pulls: "https://api.github.com/repos/daveharmswebdev/my-team-is-better/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=100&page=1",
  graphql: "https://api.github.com/graphql",
  runs: "https://api.github.com/repos/daveharmswebdev/my-team-is-better/actions/runs?branch=main&status=completed&per_page=10",
  services: "https://api.render.com/v1/services?name=my-team-is-better-api&limit=1",
  deploys: "https://api.render.com/v1/services/srv-mtib/deploys?limit=1",
  health: `${MTIB_APP}/health`,
  events: `${MTIB_APP}/ops/events?date=2026-11-29`,
};
const issueNode = (number: number, status: string, labels: string[], body = "") => ({
  status: { name: status },
  priority: { name: "P1" },
  kind: { name: "Feature" },
  content: {
    number,
    title: `Issue ${number}`,
    url: `https://github.com/daveharmswebdev/my-team-is-better/issues/${number}`,
    state: "OPEN",
    body,
    repository: { nameWithOwner: "daveharmswebdev/my-team-is-better" },
    labels: { nodes: labels.map((name) => ({ name })) },
  },
});
const mtibRoutes = (): Record<string, Route> => ({
  [MTIB.pulls]: () =>
    json(
      JSON.stringify([
        {
          number: 7,
          title: "Faster scores FR-3",
          html_url: "https://github.com/daveharmswebdev/my-team-is-better/pull/7",
          merged_at: "2026-11-29T10:00:00Z",
          body: "## What\nx\n\n## Client note\nScores load faster.\n\nNFR-2 too.",
          base: { ref: "main" },
        },
      ]),
    ),
  [MTIB.graphql]: () =>
    json(
      JSON.stringify({
        data: {
          user: {
            projectV2: {
              url: "https://github.com/users/daveharmswebdev/projects/4",
              items: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [
                  issueNode(1, "Needs founder", ["founder"]),
                  issueNode(2, "Needs you", ["from-you"]),
                  issueNode(3, "In Progress", []),
                  issueNode(4, "In Review", []),
                  issueNode(5, "Todo", ["founder"]),
                ],
              },
            },
          },
        },
      }),
    ),
  [MTIB.runs]: () => json(JSON.stringify({ workflow_runs: [{ name: "CI", conclusion: "success", html_url: "https://github.com/daveharmswebdev/my-team-is-better/actions/runs/1", updated_at: "2026-11-29T10:05:00Z", head_sha: "b".repeat(40) }] })),
  [MTIB.services]: () => json(JSON.stringify([{ service: { id: "srv-mtib", name: "my-team-is-better-api", serviceDetails: { url: MTIB_APP } } }])),
  [MTIB.deploys]: () => json(JSON.stringify([{ deploy: { status: "live", finishedAt: "2026-11-29T10:10:00Z", commit: { id: "b".repeat(40), message: "Faster scores (#7)" } } }])),
  [MTIB.health]: () => json('{"status":"ok"}'),
  [MTIB.events]: () => json(fixture("ops-events-empty.json")),
});

describe("buildSnapshot: the my-team-is-better config (#47, K-1, K-2)", () => {
  it("sends its own values in the requests and reads them back into the snapshot", async () => {
    const calls = stubFetch(mtibRoutes());
    const snapshot = await build({ config: loadConfig(MTIB_CONFIG) });

    expect(new Set(calls.map((c) => c.url))).toEqual(new Set(Object.values(MTIB)));
    expect(calls.find((c) => c.url === MTIB.graphql)!.body).toMatchObject({ variables: { login: "daveharmswebdev", number: 4 } });
    expect(calls.find((c) => c.url === MTIB.pulls)!.headers["user-agent"]).toBe("dashboard-my-team-is-better");

    expect(snapshot.repo).toBe("daveharmswebdev/my-team-is-better");
    expect(snapshot.timezone).toBe("America/Chicago");
    expect(snapshot.digest.boardUrl).toBe("https://github.com/users/daveharmswebdev/projects/4");
    expect(snapshot.digest.needsYou.map((i) => [i.number, i.fromClient])).toEqual([[1, true]]);
    // No In Review column on this board: #4 is not "we're handling it".
    expect(snapshot.digest.inProgress.map((i) => i.number)).toEqual([3]);
    expect(snapshot.digest.upNext.map((i) => [i.number, i.fromClient])).toEqual([[5, true]]);
    expect(snapshot.digest.shippedToday).toEqual([
      { number: 7, title: "Faster scores FR-3", url: "https://github.com/daveharmswebdev/my-team-is-better/pull/7", mergedAt: "2026-11-29T10:00:00Z", clientNote: "Scores load faster.", requirements: ["FR-3"] },
    ]);
    expect(snapshot.status.health).toMatchObject({ ok: true, httpStatus: 200 });
    expect(snapshot.status.deploy).toMatchObject({ status: "live", commitUrl: `https://github.com/daveharmswebdev/my-team-is-better/commit/${"b".repeat(40)}` });
    expect(snapshot.status.ci).toMatchObject({ conclusion: "success" });
  });
});
