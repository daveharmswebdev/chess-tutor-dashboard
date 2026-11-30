import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderPage } from "../../src/page.ts";
import type { AppEvents, Snapshot, Uptime, Usage } from "../../src/types.ts";

/** The fixture carries no uptime, appEvents or usage: the older-snapshot case (O-4). */
const fixture = (): Snapshot => JSON.parse(readFileSync(new URL("../fixtures/snapshot.json", import.meta.url), "utf8")) as Snapshot;

const render = (s: Snapshot) => renderPage(s, [s.date, "2026-11-15"], true, undefined, { now: new Date(s.generatedAt) });

const uptime: Uptime = {
  checkedAt: "2026-11-30T14:00:00Z",
  provider: "uptimerobot",
  days: 7,
  unavailable: null,
  url: "https://stats.uptimerobot.com/oCZnFjfe1c",
  stats: { ratio: 99.912, downtimeSeconds: 840, incidents: 2, from: "2026-11-23T14:00:00Z", to: "2026-11-30T14:00:00Z" },
};
// Failing sources still count: the page read from them, and says so in their own panels (P-2).
const appEvents: AppEvents = { checkedAt: "2026-11-30T14:00:00Z", events: null, unavailable: "The app did not answer", unworded: 0 };
const usage: Usage = { checkedAt: "2026-11-30T14:00:00Z", stats: null, unavailable: "The app did not answer", pricesUrl: null };

const variant = (p: { uptime?: boolean; appEvents?: boolean; usage?: boolean }): Snapshot => {
  const s = fixture();
  return {
    ...s,
    status: p.uptime ? { ...s.status, uptime } : s.status,
    ...(p.appEvents ? { appEvents } : {}),
    ...(p.usage ? { usage } : {}),
  };
};

/** The footer's source claim, as rendered. */
function claim(html: string): string {
  const m = html.match(/<div class="footer-claim">[\s\S]*?<p>([\s\S]*?)<\/p>/);
  expect(m).not.toBeNull();
  return m![1];
}

const AI = " <em>Nothing here is written by AI.</em>";

describe("footer source claim (#63, P-1, P-4, O-4)", () => {
  it("names exactly today's sources when the snapshot carries none of uptime, appEvents or usage", () => {
    expect(claim(render(variant({})))).toBe(`Every fact on this page is copied from GitHub, Render or a committed file.${AI}`);
  });

  it("adds UptimeRobot when the snapshot carries uptime", () => {
    expect(claim(render(variant({ uptime: true })))).toBe(
      `Every fact on this page is copied from GitHub, Render, UptimeRobot or a committed file.${AI}`,
    );
  });

  it("adds the app's own records when the snapshot carries appEvents", () => {
    expect(claim(render(variant({ appEvents: true })))).toBe(
      `Every fact on this page is copied from GitHub, Render, the app's own records or a committed file.${AI}`,
    );
  });

  it("adds the app's own records when the snapshot carries usage", () => {
    expect(claim(render(variant({ usage: true })))).toBe(
      `Every fact on this page is copied from GitHub, Render, the app's own records or a committed file.${AI}`,
    );
  });

  it("names the app's own records once when the snapshot carries both appEvents and usage", () => {
    expect(claim(render(variant({ appEvents: true, usage: true })))).toBe(
      `Every fact on this page is copied from GitHub, Render, the app's own records or a committed file.${AI}`,
    );
  });

  it("prints the full approved sentence when the snapshot carries all three", () => {
    expect(claim(render(variant({ uptime: true, appEvents: true, usage: true })))).toBe(
      `Every fact on this page is copied from GitHub, Render, UptimeRobot, the app's own records or a committed file.${AI}`,
    );
  });
});
