/**
 * The page, the server and the slot clock read every project-specific value from the dashboard
 * config (#48, K-1, K-2). chess-tutor's config gives today's page; another project's config gives
 * that project's page with nothing of chess-tutor left in it. Config wording is printed word for
 * word (P-1), HTML-safe. No network: inject() and a stubbed fetch only.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig, type DashboardConfig } from "../../src/config.ts";
import { renderPage } from "../../src/page.ts";
import { buildApp } from "../../src/server.ts";
import { startSlotClock } from "../../src/dispatch.ts";
import type { Snapshot } from "../../src/types.ts";

const fixture = (): Snapshot => JSON.parse(readFileSync(new URL("../fixtures/snapshot.json", import.meta.url), "utf8")) as Snapshot;
const chess = (): DashboardConfig => loadConfig(new URL("../fixtures/config/chess-tutor.json", import.meta.url).pathname);
const pilot = (): DashboardConfig => loadConfig(new URL("../fixtures/config/my-team-is-better.json", import.meta.url).pathname);

/** Fixture with a PR that has no client note, so the PR title tag shows. */
const withTitleOnlyPr = (s: Snapshot): Snapshot => {
  s.digest.shippedToday = [{ number: 7, title: "Add a thing", url: `https://github.com/${s.repo}/pull/7`, mergedAt: s.generatedAt, clientNote: null, requirements: [] }];
  return s;
};

const render = (s: Snapshot, config: DashboardConfig) => renderPage(s, [s.date, "2026-11-15"], true, undefined, { config });
const labels = (html: string) => [...html.matchAll(/<span class="section-label">(\d\d · [^<]+)<\/span>/g)].map((m) => m[1]);

describe("chess-tutor's config gives today's page (#48, K-2)", () => {
  it("title, hero label, PR title hover text, footer links and both Coming next cards", () => {
    const s = withTitleOnlyPr(fixture());
    delete s.demo;
    const html = render(s, chess());
    expect(html).toContain("<title>Chess Tutor · Daily status</title>");
    expect(html).toMatch(/<span class="section-label">Chess Tutor · [A-Z][a-z]+day, /);
    expect(html).toContain(`<span class="tag" title="Plain-language client notes on every change are being added (chess-tutor #61). Until then this is the change's title.">PR title</span>`);
    expect(html).toContain(`href="https://github.com/daveharmswebdev/chess-tutor-dashboard/blob/main/snapshots/${s.date}.json"`);
    expect(html).toContain("<h2>Two more <em>windows</em> in</h2>");
    expect(html).toContain(`      <div class="card pane soon"><span class="card-index">Daily</span><h3>Today's demo video</h3><p class="quiet">A short video of the live app each day, with the tutor catching a planned mistake. Being built in <a href="https://github.com/${s.repo}/issues/59" target="_blank" rel="noopener">#59</a>.</p></div>\n`);
    expect(html).toContain(`<h3>Usage and health</h3><p class="quiet">Games played, tutor replies, response times, errors and AI cost for the day. Being built in <a href="https://github.com/${s.repo}/issues/60" target="_blank" rel="noopener">#60</a>.</p></div>`);
  });

  it("with a demo field in the snapshot, one card and the 'One more' heading", () => {
    const s = fixture();
    s.demo = null;
    const html = render(s, chess());
    expect(html).toContain("<h2>One more <em>window</em> in</h2>");
    expect(html).not.toContain("/issues/59");
    expect(html).toContain("/issues/60");
  });

  it("the damaged-file link uses the config's dashboard repo and branch", () => {
    const s = fixture();
    const config = { ...chess(), dashboard: { ...chess().dashboard, repo: "someone/their-dashboard", branch: "trunk" } };
    const html = renderPage(s, [s.date], true, { failedDate: "2026-11-17" }, { config });
    expect(html).toContain(`href="https://github.com/someone/their-dashboard/blob/trunk/snapshots/2026-11-17.json"`);
    expect(html).toContain(`href="https://github.com/someone/their-dashboard/blob/trunk/snapshots/${s.date}.json"`);
  });

  it("without a config option the repo's own config is loaded", () => {
    const s = withTitleOnlyPr(fixture());
    expect(renderPage(s, [s.date], true)).toBe(renderPage(s, [s.date], true, undefined, { config: chess() }));
  });
});

describe("another project's config (#48, K-1)", () => {
  // The fixture as a pilot's snapshot would hold it: every chess-tutor address swapped for the pilot's,
  // so anything of chess-tutor left in the HTML came from the page itself.
  const text = readFileSync(new URL("../fixtures/snapshot.json", import.meta.url), "utf8").replace(/chess[- ]?tutor/gi, "my-team-is-better");
  const s = withTitleOnlyPr(JSON.parse(text) as Snapshot);
  s.repo = "daveharmswebdev/my-team-is-better";
  const config = pilot();
  const html = render(s, config);

  it("shows its project name in the title and hero", () => {
    expect(html).toContain("<title>My Team Is Better · Daily status</title>");
    expect(html).toMatch(/<span class="section-label">My Team Is Better · [A-Z][a-z]+day, /);
  });

  it("puts its prTitleNote on the PR title tag", () => {
    expect(html).toContain(`<span class="tag" title="This change has no plain-language note yet, so this is its title.">PR title</span>`);
  });

  it("links the footer to its dashboard repo", () => {
    expect(html).toContain(`href="https://github.com/daveharmswebdev/dashboard-my-team-is-better/blob/main/snapshots/${s.date}.json"`);
  });

  it("has no Coming next section", () => {
    expect(html).not.toContain("Coming next");
    expect(html).not.toContain("card pane soon");
    expect(labels(html).at(-1)).toMatch(/· Progress$/);
  });

  it("mentions nothing of chess-tutor", () => {
    expect(html).not.toMatch(/chess[- ]tutor/i);
    expect(html).not.toContain("#61");
  });
});

describe("Coming next from config.page.upcoming", () => {
  const card = (title: string, issue: number) => ({ label: "Weekly", title, text: `About ${title}.`, issue });
  const withUpcoming = (upcoming: DashboardConfig["page"]["upcoming"]): DashboardConfig => ({ ...chess(), page: { ...chess().page, upcoming } });

  it("upcoming [] leaves no Coming next section", () => {
    const html = render(fixture(), withUpcoming([]));
    expect(html).not.toContain("Coming next");
    expect(labels(html).at(-1)).toMatch(/· Progress$/);
  });

  it("three cards give 'Three more <em>windows</em> in', in order, with their label", () => {
    const html = render(fixture(), withUpcoming([card("A", 1), card("B", 2), card("C", 3)]));
    expect(html).toContain("<h2>Three more <em>windows</em> in</h2>");
    expect(html.indexOf("<h3>A</h3>")).toBeLessThan(html.indexOf("<h3>B</h3>"));
    expect(html.indexOf("<h3>B</h3>")).toBeLessThan(html.indexOf("<h3>C</h3>"));
    expect(html).toContain(`<span class="card-index">Weekly</span><h3>C</h3><p class="quiet">About C. Being built in`);
  });

  it.each([
    [1, "One more <em>window</em> in"],
    [2, "Two more <em>windows</em> in"],
    [10, "Ten more <em>windows</em> in"],
    [11, "11 more <em>windows</em> in"],
  ])("%i cards: %s", (n, heading) => {
    const html = render(fixture(), withUpcoming(Array.from({ length: n }, (_, i) => card(`T${i}`, i + 1))));
    expect(html).toContain(`<h2>${heading}</h2>`);
  });

  it("a demo card is shown only while the snapshot has no demo field; none shown leaves no section", () => {
    const demoOnly = withUpcoming([{ ...card("Demo", 5), untilSnapshotHas: "demo" }]);
    const without = fixture();
    delete without.demo;
    expect(render(without, demoOnly)).toContain("<h3>Demo</h3>");
    const withDemo = fixture();
    withDemo.demo = null;
    const html = render(withDemo, demoOnly);
    expect(html).not.toContain("<h3>Demo</h3>");
    expect(html).not.toContain("Coming next");
  });

  it("escapes & < > \" in config wording and keeps an apostrophe raw", () => {
    const config = withUpcoming([{ label: `L<b>&"`, title: `Tom's <i>"x"</i> & co`, text: `T<script>`, issue: 9 }]);
    config.page.prTitleNote = `Note's "q" <b> & more`;
    config.project = { name: `A&B <Co> "x" Joe's` };
    const html = render(withTitleOnlyPr(fixture()), config);
    expect(html).toContain(`<h3>Tom's &lt;i&gt;&quot;x&quot;&lt;/i&gt; &amp; co</h3>`);
    expect(html).toContain(`<span class="card-index">L&lt;b&gt;&amp;&quot;</span>`);
    expect(html).toContain(`<p class="quiet">T&lt;script&gt; Being built in`);
    expect(html).toContain(`title="Note's &quot;q&quot; &lt;b&gt; &amp; more">PR title</span>`);
    expect(html).toContain(`<title>A&amp;B &lt;Co&gt; &quot;x&quot; Joe's · Daily status</title>`);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<i>");
  });
});

describe("server realm from project.name (#48)", () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });
  const dir = () => {
    const d = mkdtempSync(join(tmpdir(), "dashboard-config-"));
    dirs.push(d);
    writeFileSync(join(d, "2026-11-16.json"), JSON.stringify(fixture()));
    return d;
  };

  it("chess-tutor's config keeps the realm 'Chess Tutor status'", async () => {
    const app = await buildApp({ password: "pw", snapshotsDir: dir() });
    const res = await app.inject({ url: "/" });
    await app.close();
    expect(res.headers["www-authenticate"]).toBe(`Basic realm="Chess Tutor status", charset="UTF-8"`);
  });

  it("another config gives its own realm and page", async () => {
    const app = await buildApp({ password: "pw", snapshotsDir: dir(), config: pilot() });
    const res = await app.inject({ url: "/" });
    const ok = await app.inject({ url: "/", headers: { authorization: `Basic ${Buffer.from("c:pw").toString("base64")}` } });
    await app.close();
    expect(res.headers["www-authenticate"]).toBe(`Basic realm="My Team Is Better status", charset="UTF-8"`);
    expect(ok.body).toContain("<title>My Team Is Better · Daily status</title>");
  });
});

describe("slot clock from config (#48)", () => {
  it("dispatches to the config's dashboard repo at its branch and time zone", async () => {
    const timers: { fn: () => void; ms: number }[] = [];
    const setTimeout = ((fn: () => void, ms: number) => {
      timers.push({ fn, ms });
      return { unref() { return this; } };
    }) as unknown as typeof globalThis.setTimeout;
    const calls: { url: string; body: string }[] = [];
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith("https://api.github.com/repos/someone/their-dashboard/actions/workflows/")) throw new Error(`Unexpected URL in test: ${url}`);
      calls.push({ url, body: String(init?.body) });
      return new Response(null, { status: 204 });
    }) as typeof globalThis.fetch;
    const config: DashboardConfig = { ...pilot(), dashboard: { ...pilot().dashboard, repo: "someone/their-dashboard", branch: "trunk", timezone: "UTC" } };
    let t = new Date("2026-11-28T15:22:00Z");
    const lines: string[] = [];
    startSlotClock({ env: { GH_DISPATCH_TOKEN: "test-only-token", DISPATCH_TIMES: "10:00" }, config, log: (l) => lines.push(l), fetch, setTimeout, now: () => t });
    t = new Date("2026-11-28T15:23:00Z");
    timers[0]!.fn();
    await new Promise((r) => globalThis.setTimeout(r, 0));
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.github.com/repos/someone/their-dashboard/actions/workflows/snapshot.yml/dispatches",
      "https://api.github.com/repos/someone/their-dashboard/actions/workflows/demo.yml/dispatches",
    ]);
    for (const c of calls) expect(JSON.parse(c.body)).toEqual({ ref: "trunk", inputs: { slot: "true" } });
    // 10:00 UTC (+2 min) on the 29th, not 10:00 Chicago.
    expect(timers[1]!.ms).toBe(new Date("2026-11-29T10:02:00Z").getTime() - t.getTime());
    expect(lines.join("\n")).toContain("in someone/their-dashboard at 10:00 UTC");
  });
});
