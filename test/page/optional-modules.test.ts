/**
 * A section whose snapshot field is absent isn't shown at all, and the section numbers close up
 * (#49, K-2, D-3, D-6, D-8, O-4). The page keys on field presence alone: progress, demo and
 * appEvents are each left out on their own; with all of them present the page is unchanged.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.ts";
import { renderPage } from "../../src/page.ts";
import type { Snapshot } from "../../src/types.ts";

const fixture = (): Snapshot => JSON.parse(readFileSync(new URL("../fixtures/snapshot.json", import.meta.url), "utf8")) as Snapshot;
const pilot = () => loadConfig(new URL("../fixtures/config/my-team-is-better.json", import.meta.url).pathname);

/** The fixture with every optional module field present. */
const full = (): Snapshot => ({
  ...fixture(),
  demo: null,
  demoPlannedAt: "2026-11-16T22:00:00Z",
  glossarySource: {
    repo: "daveharmswebdev/chess-tutor",
    path: "docs/glossary.json",
    commit: "0123456789abcdef0123456789abcdef01234567",
    url: "https://github.com/daveharmswebdev/chess-tutor/blob/0123456789abcdef0123456789abcdef01234567/docs/glossary.json",
  },
  appEvents: { checkedAt: "2026-11-16T21:50:00Z", events: [], unavailable: null, unworded: 0 },
});

const without = (...keys: (keyof Snapshot)[]): Snapshot => {
  const s = full();
  for (const k of keys) delete s[k];
  return s;
};

const render = (s: Snapshot, config = loadConfig()) => renderPage(s, [s.date, "2026-11-15"], true, undefined, { now: new Date(s.generatedAt), config });
const labels = (html: string) => [...html.matchAll(/<span class="section-label">(\d\d · [^<]+)<\/span>/g)].map((m) => m[1]);
const noJunk = (html: string) => expect(html).not.toMatch(/>\s*(undefined|null|NaN)\s*<|undefined|NaN/);

describe("optional sections leave no gap (#49, K-2, O-4)", () => {
  it("with every field present, shows every section in order", () => {
    const html = render(full());
    expect(labels(html)).toEqual(["01 · Shipped", "02 · In the app", "03 · The work", "04 · Progress", "05 · Coming next"]);
    expect(html).toContain('class="card pane demo"');
    expect(html).toContain("Feature wording");
  });

  it("progress absent (appEvents present): no progress section and the numbers close up (D-3)", () => {
    const html = render(without("progress"));
    expect(labels(html)).toEqual(["01 · Shipped", "02 · In the app", "03 · The work", "04 · Coming next"]);
    expect(html).not.toContain("Against the <em>plan</em>");
    expect(html).not.toContain("Planned features with shipped work");
    expect(html).toContain('class="card pane demo"');
    noJunk(html);
  });

  it("progress and glossarySource absent: no Feature wording link, the rest renders (D-3)", () => {
    const html = render(without("progress", "glossarySource"));
    expect(labels(html)).toEqual(["01 · Shipped", "02 · In the app", "03 · The work", "04 · Coming next"]);
    expect(html).not.toContain("Feature wording");
    noJunk(html);
  });

  it("appEvents absent (progress present): no app section, Progress is 03 (D-8)", () => {
    const html = render(without("appEvents"));
    expect(labels(html)).toEqual(["01 · Shipped", "02 · The work", "03 · Progress", "04 · Coming next"]);
    expect(html).not.toContain("What the app <em>did</em>");
    expect(html).toContain('class="card pane demo"');
  });

  it("demo absent (others present): no demo card in Shipped, numbering unchanged (D-6)", () => {
    const html = render(without("demo", "demoPlannedAt"));
    expect(labels(html)).toEqual(["01 · Shipped", "02 · In the app", "03 · The work", "04 · Progress", "05 · Coming next"]);
    expect(html).not.toContain('class="card pane demo"');
    expect(html).not.toContain("Demos are scheduled to run");
  });

  it("progress and appEvents absent: Shipped 01, Work 02, Coming next 03", () => {
    const html = render(without("progress", "appEvents"));
    expect(labels(html)).toEqual(["01 · Shipped", "02 · The work", "03 · Coming next"]);
    noJunk(html);
  });

  it("all three absent with no glossarySource, on the my-team-is-better config: Shipped 01, Work 02, nothing else", () => {
    const s = without("progress", "demo", "demoPlannedAt", "appEvents", "glossarySource");
    s.repo = "daveharmswebdev/my-team-is-better";
    const html = render(s, pilot());
    expect(labels(html)).toEqual(["01 · Shipped", "02 · The work"]);
    expect(html).not.toContain("Coming next");
    expect(html).not.toContain("Against the <em>plan</em>");
    expect(html).not.toContain("What the app <em>did</em>");
    expect(html).not.toContain('class="card pane demo"');
    expect(html).not.toContain("Feature wording");
    expect(html).not.toMatch(/not connected/i);
    noJunk(html);
  });

  it("an older committed-style snapshot (progress, no newer fields) still renders as before (O-4)", () => {
    const html = render(fixture());
    expect(labels(html)).toEqual(["01 · Shipped", "02 · The work", "03 · Progress", "04 · Coming next"]);
    expect(html).toContain("Against the <em>plan</em>");
  });
});
