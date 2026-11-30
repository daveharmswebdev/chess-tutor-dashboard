import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderPage } from "../../src/page.ts";
import type { Snapshot, Uptime, UptimeStats } from "../../src/types.ts";

/** The fixture has no uptime: it is the older-snapshot case (O-4). New cases spread it. */
const fixture = (): Snapshot => JSON.parse(readFileSync(new URL("../fixtures/snapshot.json", import.meta.url), "utf8")) as Snapshot;

const render = (s: Snapshot) => renderPage(s, [s.date, "2026-11-15"], true, undefined, { now: new Date(s.generatedAt) });

const STATUS_PAGE = "https://stats.uptimerobot.com/oCZnFjfe1c";

const stats = (p: Partial<UptimeStats> = {}): UptimeStats => ({
  ratio: 99.912,
  downtimeSeconds: 840,
  incidents: 2,
  from: "2026-11-23T14:00:00Z",
  to: "2026-11-30T14:00:00Z",
  ...p,
});
const withUptime = (u: Partial<Uptime> = {}, base: Snapshot = fixture()): Snapshot => ({
  ...base,
  status: {
    ...base.status,
    uptime: { checkedAt: "2026-11-30T14:00:00Z", provider: "uptimerobot", days: 7, unavailable: null, url: STATUS_PAGE, stats: stats(), ...u },
  },
});

/** The status strip only. */
function strip(html: string): string {
  const from = html.indexOf('<section class="strip');
  expect(from).toBeGreaterThan(-1);
  return html.slice(from, html.indexOf("</section>", from) + "</section>".length);
}
/** The metric cells of the strip, in order. */
const cells = (html: string) => strip(html).split('<div class="metric">').slice(1);
const uptimeCell = (html: string) => {
  const c = cells(html).find((x) => x.includes("Uptime, "));
  expect(c).toBeDefined();
  return c!;
};
const value = (cell: string) => /<span class="metric-value tone-(\w+)">([^<]*)<\/span>/.exec(cell)!;
const detail = (cell: string) => /<div class="metric-detail">([\s\S]*?)<\/div>/.exec(cell)![1];
const link = `<a href="${STATUS_PAGE}" target="_blank" rel="noopener">UptimeRobot</a>`;

describe("uptime in the status strip (#2, D-1)", () => {
  it("renders the example directly after The app: label, floored percentage, outages, link to the source (P-4)", () => {
    const html = render(withUptime());
    const c = cells(html);
    expect(c).toHaveLength(5);
    expect(c[0]).toContain("The app");
    expect(c[1]).toContain('<span class="mono-label">Uptime, 7 days</span>');
    expect(value(c[1])[2]).toBe("99.9%");
    expect(value(c[1])[1]).toBe("good");
    expect(detail(c[1])).toBe(`2 outages, 14 min down · ${link}`);
    expect(c[2]).toContain("Version live");
    expect(strip(html)).toContain('<section class="strip strip-uptime gap-grid-segmented" aria-label="Status">');
  });

  it("uses the window length from the snapshot", () => {
    expect(uptimeCell(render(withUptime({ days: 30 })))).toContain("Uptime, 30 days");
  });

  it.each([
    [1, "Uptime, 1 day"],
    [2, "Uptime, 2 days"],
    [7, "Uptime, 7 days"],
  ])("counts the window up from the day monitoring began (#66): %s -> %s", (days, label) => {
    const c = uptimeCell(render(withUptime({ days })));
    expect(c).toContain(`<span class="mono-label">${label}</span>`);
  });

  it.each([
    [1, "Uptime, 1 day"],
    [2, "Uptime, 2 days"],
    [7, "Uptime, 7 days"],
  ])("uses the same label rule when the monitor couldn't be read (#66): %s -> %s", (days, label) => {
    const c = uptimeCell(render(withUptime({ days, stats: null, unavailable: "UptimeRobot answered 500" })));
    expect(c).toContain(`<span class="mono-label">${label}</span>`);
    expect(value(c)[2]).toBe("Unavailable");
  });

  it("never reads 1 days", () => {
    const html = render(withUptime({ days: 1 }));
    expect(html).not.toContain("1 days");
  });

  it("shows 100% only for exactly 100", () => {
    const c = uptimeCell(render(withUptime({ stats: stats({ ratio: 100, downtimeSeconds: 0, incidents: 0 }) })));
    expect(value(c)[2]).toBe("100%");
    expect(detail(c)).toBe(`No outages · ${link}`);
  });

  it.each([
    [99.96, "99.9%"],
    [99.999, "99.9%"],
    [95, "95.0%"],
    [0, "0.0%"],
    [99.9, "99.9%"],
    [0.3, "0.3%"],
    [99.99999999999, "99.9%"],
    [99.999999999999, "99.9%"],
  ])("never rounds up (P-7): %s -> %s", (ratio, shown) => {
    const c = uptimeCell(render(withUptime({ stats: stats({ ratio }) })));
    expect(value(c)[2]).toBe(shown);
    expect(c).not.toContain("100%");
    expect(c).not.toContain("100.0%");
  });

  it("shows downtime even when the monitor counted no incidents (P-7)", () => {
    const d = detail(uptimeCell(render(withUptime({ stats: stats({ incidents: 0, downtimeSeconds: 12096 }) }))));
    expect(d).toBe(`3 h 22 min down · ${link}`);
    expect(d).not.toContain("No outages");
  });

  it("says No outages only when there were no incidents and no downtime", () => {
    expect(detail(uptimeCell(render(withUptime({ stats: stats({ incidents: 0, downtimeSeconds: 0 }) }))))).toBe(`No outages · ${link}`);
    expect(detail(uptimeCell(render(withUptime({ stats: stats({ incidents: 0, downtimeSeconds: 30 }) }))))).toBe(`under 1 min down · ${link}`);
  });

  it("names a single outage in the singular", () => {
    expect(detail(uptimeCell(render(withUptime({ stats: stats({ incidents: 1, downtimeSeconds: 300 }) }))))).toBe(`1 outage, 5 min down · ${link}`);
  });

  it.each([
    [45, "under 1 min"],
    [60, "1 min"],
    [61, "2 min"],
    [89, "2 min"],
    [7260, "2 h 1 min"],
    [3600, "1 h"],
    [3601, "1 h 1 min"],
    [3629, "1 h 1 min"],
    [840, "14 min"],
    [3570, "1 h"],
    [3599, "1 h"],
    [7170, "2 h"],
  ])("formats %s s of downtime as %s", (downtimeSeconds, words) => {
    expect(detail(uptimeCell(render(withUptime({ stats: stats({ incidents: 3, downtimeSeconds }) }))))).toBe(`3 outages, ${words} down · ${link}`);
  });

  it.each([
    [100, "good"],
    [99, "good"],
    [98.9, "warn"],
    [95, "warn"],
    [94.9, "bad"],
    [0, "bad"],
  ])("tone at %s is %s", (ratio, tone) => {
    expect(value(uptimeCell(render(withUptime({ stats: stats({ ratio }) }))))[1]).toBe(tone);
  });

  it("shows Unavailable, the escaped reason and the link when the monitor couldn't be read (P-2)", () => {
    const c = uptimeCell(render(withUptime({ stats: null, unavailable: `UptimeRobot answered 401 <script>&"'` })));
    expect(value(c)[1]).toBe("muted");
    expect(value(c)[2]).toBe("Unavailable");
    expect(detail(c)).toBe(`UptimeRobot answered 401 &lt;script&gt;&amp;&quot;&#39; · ${link}`);
    expect(c).not.toMatch(/\d%/);
    expect(c).not.toContain("<script>");
  });

  it("escapes the status page URL", () => {
    const c = uptimeCell(render(withUptime({ url: `https://stats.uptimerobot.com/x"><b>` })));
    expect(c).toContain('href="https://stats.uptimerobot.com/x&quot;&gt;&lt;b&gt;"');
    expect(c).not.toContain("<b>");
  });

  it("renders the strip exactly as before when uptime is absent (O-4)", () => {
    const html = render(fixture());
    expect(cells(html)).toHaveLength(4);
    expect(strip(html)).toContain('<section class="strip gap-grid-segmented" aria-label="Status">');
    expect(html).not.toContain("strip-uptime");
    expect(html).not.toContain("Uptime, ");
  });

  it("removing uptime gives the same page as the fixture", () => {
    const s = withUptime();
    const { uptime: _drop, ...status } = s.status;
    expect(render({ ...s, status })).toBe(render(fixture()));
  });
});
