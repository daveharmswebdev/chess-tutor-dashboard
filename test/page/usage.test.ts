import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderPage } from "../../src/page.ts";
import type { Snapshot, Usage, UsageCounts, UsageStats } from "../../src/types.ts";

/** The fixture has no usage: it is the older-snapshot case (O-4). New cases spread it. */
const fixture = (): Snapshot => JSON.parse(readFileSync(new URL("../fixtures/snapshot.json", import.meta.url), "utf8")) as Snapshot;

const render = (s: Snapshot) => renderPage(s, [s.date, "2026-11-15"], true, undefined, { now: new Date(s.generatedAt) });

const PRICES = "https://github.com/daveharmswebdev/chess-tutor/blob/main/config/models.json";

const player = (): UsageCounts => ({
  gamesStarted: 12,
  tutorReplies: 40,
  tutorLatencyMs: { p50: 2140, p95: 6800 },
  errors: { invalid_reply: 2, bot_failed: 1 },
  claude: { requests: 45, inputTokens: 90000, outputTokens: 12000, cacheReadInputTokens: 50000, cacheCreationInputTokens: 4000, spendUsd: 0.4213 },
});
const demo = (): UsageCounts => ({
  gamesStarted: 1,
  tutorReplies: 3,
  tutorLatencyMs: { p50: 1900, p95: 2500 },
  errors: {},
  claude: { requests: 3, inputTokens: 6000, outputTokens: 800, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, spendUsd: 0.031 },
});
const stats = (p: Partial<UsageCounts> = {}, d: Partial<UsageCounts> = {}): UsageStats => ({
  version: 1,
  date: "2026-11-28",
  generatedAt: "2026-11-29T14:00:00Z",
  player: { ...player(), ...p },
  demo: { ...demo(), ...d },
});
const withUsage = (u: Partial<Usage> = {}, base: Snapshot = fixture()): Snapshot => ({
  ...base,
  usage: { checkedAt: "2026-11-29T14:00:00Z", unavailable: null, pricesUrl: PRICES, stats: stats(), ...u },
});
const spend = (playerUsd: number, demoUsd: number) =>
  stats({ claude: { ...player().claude, spendUsd: playerUsd } }, { claude: { ...demo().claude, spendUsd: demoUsd } });

/** The usage section only, so assertions don't match text elsewhere on the page. */
function section(html: string): string {
  const start = html.indexOf("Running costs");
  expect(start).toBeGreaterThan(-1);
  const from = html.lastIndexOf("<section ", start);
  return html.slice(from, html.indexOf("</section>", start) + "</section>".length);
}

/** A whole section by its number, e.g. "05". */
function numbered(html: string, n: string): string {
  const start = html.indexOf(`<span class="section-label">${n} · `);
  expect(start).toBeGreaterThan(-1);
  const from = html.lastIndexOf("<section", start);
  return html.slice(from, html.indexOf("</section>", start) + "</section>".length);
}

describe("usage and AI cost section (#7, D-7)", () => {
  it("shows the full panel for the example day", () => {
    const html = section(render(withUsage()));
    expect(html).toContain("02 · Running costs");
    expect(html).toContain("What the app <em>cost</em>");
    expect(html).toContain("AI cost");
    expect(html).toContain("$0.45");
    expect(html).toContain("Nov 28 (UTC day)");
    expect(html).toContain("$0.42 from people using the app · $0.03 from the dashboard&#39;s daily demo");
    for (const [label, value] of [
      ["Games started", "12"],
      ["Tutor replies", "40"],
      ["Typical reply time", "2.1 s"],
      ["Slowest replies (95th percentile)", "6.8 s"],
      ["Errors", "3"],
    ]) {
      expect(html).toMatch(new RegExp(`${label.replace(/[()]/g, "\\$&")}</span>\\s*<span class="metric-value[^"]*">${value}</span>`));
    }
    expect(html).toContain(`AI cost is the app&#39;s own estimate: the tokens each request used, priced per model (<a href="${PRICES}" target="_blank" rel="noopener">prices</a>). It isn&#39;t an invoice.`);
    expect(html).toContain("Counted by the app · checked 8:00 AM CST");
    // Demo-only figures are not shown as figures (real use only).
    expect(html).not.toContain(">1.9 s<");
  });

  it("sits after In the app, and later sections renumber", () => {
    const base = fixture();
    const s = withUsage({}, { ...base, appEvents: { checkedAt: "2026-11-16T21:50:00Z", events: [], unavailable: null, unworded: 0 } });
    const html = render(s);
    expect(html).toContain("02 · In the app");
    expect(html).toContain("03 · Running costs");
    expect(html).toContain("04 · The work");
    expect(html.indexOf("02 · In the app")).toBeLessThan(html.indexOf("03 · Running costs"));
  });

  it("unavailable: head, the reason and the checked line, no figures", () => {
    const html = section(render(withUsage({ stats: null, unavailable: "the app returned 503" })));
    expect(html).toContain("What the app <em>cost</em>");
    expect(html).toContain("The app&#39;s usage numbers aren&#39;t available: the app returned 503");
    expect(html).toContain("Counted by the app · checked 8:00 AM CST");
    for (const t of ["AI cost", "Games started", "Tutor replies", "Errors", "$", "metric-value", "prices"]) expect(html).not.toContain(t);
  });

  it("escapes the unavailable reason", () => {
    const html = section(render(withUsage({ stats: null, unavailable: `<script>alert("x")</script>` })));
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
  });

  it("zero spend reads $0.00; a tiny spend reads under $0.01", () => {
    const zero = section(render(withUsage({ stats: spend(0, 0) })));
    expect(zero).toContain(">$0.00<");
    expect(zero).toContain("$0.00 from people using the app · $0.00 from the dashboard&#39;s daily demo");
    const tiny = section(render(withUsage({ stats: spend(0.002, 0) })));
    expect(tiny).toContain(">under $0.01<");
    expect(tiny).toContain("under $0.01 from people using the app · $0.00 from the dashboard&#39;s daily demo");
    const big = section(render(withUsage({ stats: spend(1234.3, 0) })));
    expect(big).toContain("$1234.30");
  });

  it("null latency reads No replies; sub-second latency is in ms", () => {
    const none = section(render(withUsage({ stats: stats({ tutorReplies: 0, tutorLatencyMs: { p50: null, p95: null } }) })));
    expect(none).toMatch(/Typical reply time<\/span>\s*<span class="metric-value[^"]*">No replies</);
    expect(none).toMatch(/Slowest replies \(95th percentile\)<\/span>\s*<span class="metric-value[^"]*">No replies</);
    const fast = section(render(withUsage({ stats: stats({ tutorLatencyMs: { p50: 640, p95: 999 } }) })));
    expect(fast).toContain(">640 ms<");
    expect(fast).toContain(">999 ms<");
  });

  it("counts use thousands separators", () => {
    const html = section(render(withUsage({ stats: stats({ gamesStarted: 12345, tutorReplies: 1000000 }) })));
    expect(html).toContain(">12,345<");
    expect(html).toContain(">1,000,000<");
  });

  it("pricesUrl null: the fine print has no link", () => {
    const html = section(render(withUsage({ pricesUrl: null })));
    expect(html).toContain("AI cost is the app&#39;s own estimate: the tokens each request used, priced per model. It isn&#39;t an invoice.");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("prices");
  });

  it("never prints the error codes, only the total", () => {
    const html = render(withUsage());
    expect(html).not.toContain("invalid_reply");
    expect(html).not.toContain("bot_failed");
  });

  it("no errors reads 0", () => {
    const html = section(render(withUsage({ stats: stats({ errors: {} }) })));
    expect(html).toMatch(/Errors<\/span>\s*<span class="metric-value[^"]*">0</);
  });
});

describe("usage absent (O-4) and Coming next", () => {
  it("no usage: no panel, the Usage and health card stays", () => {
    const html = render(fixture());
    expect(html).not.toContain("Running costs");
    expect(html).not.toContain("What the app <em>cost</em>");
    const next = numbered(html, "04");
    expect(next).toContain("Two more <em>windows</em> in");
    expect(next).toContain("<h3>Usage and health</h3>");
  });

  it.each([
    ["with stats", {}],
    ["unavailable", { stats: null, unavailable: "the app returned 503" }],
  ] as const)("usage present (%s): the Usage and health card leaves and the count follows", (_name, u) => {
    const html = render(withUsage(u));
    expect(html).not.toContain("<h3>Usage and health</h3>");
    const next = numbered(html, "05");
    expect(next).toContain("Coming next");
    expect(next).toContain("One more <em>window</em> in");
    expect(next).toContain("<h3>Today's demo video</h3>");
  });

  it("usage and demo both present: no Coming next section", () => {
    const base = fixture();
    const html = render(withUsage({}, { ...base, demo: null }));
    expect(html).not.toContain("Coming next");
  });
});
