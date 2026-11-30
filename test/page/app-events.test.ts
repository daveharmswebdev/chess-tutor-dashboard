import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderPage } from "../../src/page.ts";
import type { AppEvent, AppEvents, Snapshot } from "../../src/types.ts";

/** The fixture has no appEvents: it is the older-snapshot case (O-4). New cases spread it. */
const fixture = (): Snapshot => JSON.parse(readFileSync(new URL("../fixtures/snapshot.json", import.meta.url), "utf8")) as Snapshot;

const render = (s: Snapshot) => renderPage(s, [s.date, "2026-11-15"], true, undefined, { now: new Date(s.generatedAt) });

const withEvents = (e: Partial<AppEvents>): Snapshot => ({
  ...fixture(),
  appEvents: { checkedAt: "2026-11-16T21:50:00Z", events: [], unavailable: null, unworded: 0, ...e },
});

/** The app-events section only, so assertions don't match text elsewhere on the page. */
function section(html: string): string {
  const start = html.indexOf("In the app");
  expect(start).toBeGreaterThan(-1);
  const from = html.lastIndexOf("<section ", start);
  return html.slice(from, html.indexOf("</section>", start) + "</section>".length);
}

const reply = (at: string, latencyMs: number): AppEvent => ({ at, code: "tutor.reply", label: "The tutor answered a question", latencyMs });
const deploy = (at: string, commitUrl?: string): AppEvent => ({
  at,
  code: "deploy.live",
  label: "A new version of the app went live",
  commit: "b4284ad1234567890abcdef1234567890abcdef1",
  ...(commitUrl ? { commitUrl } : {}),
});

describe("app events section (#20, D-8)", () => {
  it("(a) lists events in time order with time, label, latency and the deploy commit", () => {
    const html = section(render(withEvents({
      events: [
        deploy("2026-11-16T15:00:00Z", "https://github.com/daveharmswebdev/chess-tutor/commit/b4284ad1234567890abcdef1234567890abcdef1"),
        reply("2026-11-16T16:05:00Z", 4200),
        { at: "2026-11-16T17:10:00Z", code: "opening.fallback", label: "The opening database couldn't be reached, so the bot used the engine" },
      ],
    })));
    expect(html).toContain("What the app <em>did</em>");
    expect(html).toContain("9:00 AM CST · A new version of the app went live · ");
    expect(html).toContain('<a href="https://github.com/daveharmswebdev/chess-tutor/commit/b4284ad1234567890abcdef1234567890abcdef1" target="_blank" rel="noopener">b4284ad</a>');
    expect(html).toContain("10:05 AM CST · The tutor answered a question · 4.2 s");
    expect(html).toContain("11:10 AM CST · The opening database couldn&#39;t be reached, so the bot used the engine");
    const order = ["9:00 AM", "10:05 AM", "11:10 AM"].map((t) => html.indexOf(t));
    expect(order).toEqual([...order].sort((x, y) => x - y));
    expect(html).not.toContain("<details");
  });

  it("formats latency as seconds with one decimal", () => {
    const html = section(render(withEvents({
      events: [reply("2026-11-16T16:00:00Z", 4200), reply("2026-11-16T16:01:00Z", 800), reply("2026-11-16T16:02:00Z", 12345)],
    })));
    expect(html).toContain("· 4.2 s");
    expect(html).toContain("· 0.8 s");
    expect(html).toContain("· 12.3 s");
  });

  it("shows a plain short sha when the deploy has no commitUrl", () => {
    const html = section(render(withEvents({ events: [deploy("2026-11-16T15:00:00Z")] })));
    expect(html).toContain("A new version of the app went live · b4284ad");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("b4284ad1");
  });

  it("escapes labels and never prints the event code", () => {
    const html = render(withEvents({
      events: [{ at: "2026-11-16T16:00:00Z", code: "tutor.<script>", label: `Tutor <b> & "quoted"` }, reply("2026-11-16T16:01:00Z", 900)],
    }));
    expect(section(html)).toContain("Tutor &lt;b&gt; &amp; &quot;quoted&quot;");
    expect(html).not.toContain("<b> &");
    expect(html).not.toContain("tutor.reply");
    expect(html).not.toContain("tutor.&lt;script");
    expect(html).not.toContain("tutor.<script");
  });

  it("with 13 events shows the last 12 and folds the first one, closed", () => {
    const events = Array.from({ length: 13 }, (_, i) => reply(`2026-11-16T${String(14 + Math.floor(i / 6)).padStart(2, "0")}:${String((i % 6) * 10).padStart(2, "0")}:00Z`, 1000 + i * 100));
    const html = section(render(withEvents({ events })));
    const fold = html.slice(html.indexOf('<details class="fold">'), html.indexOf("</details>"));
    expect(fold).toContain("<summary>");
    expect(fold).toContain(">1 earlier event<");
    expect(fold).toContain("· 1.0 s");
    expect(fold).not.toContain("· 1.1 s");
    expect(html).not.toContain("<details class=\"fold\" open");
    expect(html.indexOf("<details")).toBeLessThan(html.indexOf("· 1.1 s"));
    const after = html.slice(html.indexOf("</details>"));
    expect((after.match(/<li/g) ?? []).length).toBe(12);
    expect(after).toContain("· 2.2 s");
  });

  it("with 14 events folds the first two under a plural summary", () => {
    const events = Array.from({ length: 14 }, (_, i) => reply(`2026-11-16T15:${String(i * 3).padStart(2, "0")}:00Z`, 1000 + i * 100));
    const html = section(render(withEvents({ events })));
    expect(html).toContain(">2 earlier events<");
    const fold = html.slice(html.indexOf('<details class="fold">'), html.indexOf("</details>"));
    expect((fold.match(/<li/g) ?? []).length).toBe(2);
  });

  it("(b) an empty record says so up to when it was checked, in one quiet line", () => {
    const html = section(render(withEvents({ events: [] })));
    expect(html).toContain('<p class="quiet">No events recorded up to 3:50 PM CST.</p>');
    expect(html).not.toContain("for this day");
    expect(html).not.toContain("<li");
  });

  it("(b+d) an empty record with unworded events shows only the unworded line (P-7)", () => {
    const html = section(render(withEvents({ events: [], unworded: 2 })));
    expect(html).toContain('<p class="quiet">2 events couldn&#39;t be shown: their client wording hasn&#39;t been written yet.</p>');
    expect(html).not.toContain("No events recorded");
  });

  it("(c) an unreadable feed shows the escaped reason, never an empty list (P-2)", () => {
    const html = section(render(withEvents({ events: null, unavailable: "The app's event feed returned 500 <oops>" })));
    expect(html).toContain('<p class="quiet">The app&#39;s event record isn&#39;t available: The app&#39;s event feed returned 500 &lt;oops&gt;</p>');
    expect(html).not.toContain("No events recorded");
    expect(html).not.toContain("<li");
  });

  it("(d) counts events without client wording, singular and plural (P-7)", () => {
    expect(section(render(withEvents({ events: [], unworded: 1 })))).toContain("1 event couldn&#39;t be shown: their client wording hasn&#39;t been written yet.");
    expect(section(render(withEvents({ events: [reply("2026-11-16T16:00:00Z", 900)], unworded: 3 })))).toContain("3 events couldn&#39;t be shown: their client wording hasn&#39;t been written yet.");
    expect(section(render(withEvents({ events: null, unavailable: "Down", unworded: 2 })))).toContain("2 events couldn&#39;t be shown");
    expect(section(render(withEvents({ events: [], unworded: 0 })))).not.toContain("couldn&#39;t be shown");
  });

  it("(e) ends with a fine line naming the source and when it was checked", () => {
    const html = section(render(withEvents({ events: [] })));
    expect(html).toContain('<p class="fine">Recorded by the app · checked 3:50 PM CST</p>');
  });
});

describe("app events numbering and older snapshots (O-4)", () => {
  const labels = (html: string) => [...html.matchAll(/<span class="section-label">(\d\d · [^<]+)<\/span>/g)].map((m) => m[1]);

  it("numbers sections 01-05 with appEvents, the new one right after Shipped", () => {
    expect(labels(render(withEvents({ events: [] })))).toEqual(["01 · Shipped", "02 · In the app", "03 · The work", "04 · Progress", "05 · Coming next"]);
  });

  const dir = new URL("../../snapshots/", import.meta.url);
  const files = (existsSync(dir) ? readdirSync(dir) : []).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f));
  it.each(files)("snapshots/%s renders, with the section only when it carries appEvents", (f) => {
    const s = JSON.parse(readFileSync(new URL(f, dir), "utf8")) as Snapshot;
    const html = renderPage(s, [s.date], false);
    expect(html).toContain("</html>");
    expect(html.includes("In the app")).toBe(s.appEvents !== undefined);
  });

  it("without appEvents has no app-events section and numbers 01-04 as before", () => {
    const html = render(fixture());
    expect(labels(html)).toEqual(["01 · Shipped", "02 · The work", "03 · Progress", "04 · Coming next"]);
    expect(html).not.toContain("app-events");
    expect(html).not.toContain("In the app");
    expect(html).not.toContain("What the app");
  });
});
