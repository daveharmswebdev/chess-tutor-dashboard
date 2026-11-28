/**
 * The demo card always has a playable video (#41, D-6, P-1, P-2, P-4, O-4): when the day has none of its
 * own, the most recent earlier committed video is shown with the approved dated sentence (#28).
 * Server tests use Fastify's inject() and temp snapshot files: no real port, no network.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { renderPage, type RenderOptions } from "../../src/page.ts";
import { buildApp } from "../../src/server.ts";
import type { Demo, Snapshot } from "../../src/types.ts";

const fixture = (): Snapshot => JSON.parse(readFileSync(new URL("../fixtures/snapshot.json", import.meta.url), "utf8")) as Snapshot;

const video = (date: string) => `https://github.com/daveharmswebdev/chess-tutor-dashboard/releases/download/demos/demo-${date}.mp4`;
const SUCCESS: Demo = {
  outcome: "success",
  recordedAt: "2026-11-15T22:40:18.390Z",
  version: "621270d89f9b95b9632a336fbd63e52574a87f37",
  versionUrl: "https://github.com/daveharmswebdev/chess-tutor/commit/621270d89f9b95b9632a336fbd63e52574a87f37",
  step: null,
  videoUrl: video("2026-11-15"),
  run: { label: "Run 1", url: "https://github.com/daveharmswebdev/chess-tutor-dashboard/actions/runs/1" },
};
const FAILED_NO_VIDEO: Demo = { ...SUCCESS, outcome: "failure", step: "the tutor's question", videoUrl: null };

// Fixture date is 2026-11-16 in America/Chicago; 23:00Z is 5 PM there the same day.
const TODAY = new Date("2026-11-16T23:00:00Z");
const LATEST = { date: "2026-11-15", recordedAt: "2026-11-15T22:40:18.390Z" };
// 22:40Z on Nov 15 is 4:40 PM CST in Chicago.
const DATED = "The video above is from Sun, Nov 15 at 4:40 PM CST.";
const PLAYER = `<video class="demo-video" src="/demo/2026-11-15.mp4" controls preload="metadata" playsinline aria-label="The latest demo video"></video>`;

const card = (html: string) => html.match(/<div class="card pane demo">[\s\S]*?<\/div>/)?.[0] ?? "";
const render = (s: Snapshot, opts: RenderOptions = {}) => renderPage(s, [s.date], true, undefined, { now: TODAY, ...opts });

describe("renderPage with latestVideo", () => {
  it("demo null: the scheduled sentence, then the earlier player, then the dated sentence", () => {
    const s: Snapshot = { ...fixture(), demo: null, demoPlannedAt: "2026-11-17T00:00:00Z" };
    const c = card(render(s, { latestVideo: LATEST }));
    const scheduled = c.indexOf("Demos are scheduled to run every day at 6:00 PM CST.");
    const player = c.indexOf(PLAYER);
    const dated = c.indexOf(`<p class="quiet">${DATED}</p>`);
    expect(scheduled).toBeGreaterThan(-1);
    expect(player).toBeGreaterThan(scheduled);
    expect(dated).toBe(player + PLAYER.length);
    expect(c.match(/<video/g)).toHaveLength(1);
  });

  it("demo null on an older day keeps its sentence and adds the earlier video", () => {
    const s: Snapshot = { ...fixture(), demo: null };
    const c = card(render(s, { latestVideo: LATEST, now: new Date("2026-11-18T12:00:00Z") }));
    expect(c).toContain("No demo ran this day.");
    expect(c.indexOf(PLAYER)).toBeGreaterThan(c.indexOf("No demo ran this day."));
    expect(c).toContain(`${PLAYER}<p class="quiet">${DATED}</p>`);
  });

  it("a failed demo without a video: the failure sentence, then the earlier player and dated sentence", () => {
    const s: Snapshot = { ...fixture(), demo: FAILED_NO_VIDEO };
    const c = card(render(s, { latestVideo: LATEST }));
    const failed = c.indexOf("Today&#39;s demo failed at the tutor&#39;s question step.");
    expect(failed).toBeGreaterThan(-1);
    expect(c.indexOf(PLAYER)).toBeGreaterThan(failed);
    expect(c).toContain(`${PLAYER}<p class="quiet">${DATED}</p>`);
  });

  it("a demo whose videoUrl is not a playable source counts as having no video", () => {
    const s: Snapshot = { ...fixture(), demo: { ...FAILED_NO_VIDEO, videoUrl: "https://example.com/x.mp4" } };
    expect(card(render(s, { latestVideo: LATEST }))).toContain(`${PLAYER}<p class="quiet">${DATED}</p>`);
  });

  it("a playable demo of its own ignores latestVideo", () => {
    const own: Snapshot = { ...fixture(), demo: { ...SUCCESS, videoUrl: video("2026-11-16"), recordedAt: "2026-11-16T22:40:00Z" } };
    const html = render(own, { latestVideo: LATEST });
    expect(html).toBe(render(own));
    expect(html).not.toContain("The latest demo video");
    const failedWithVideo: Snapshot = { ...fixture(), demo: { ...FAILED_NO_VIDEO, videoUrl: video("2026-11-16") } };
    expect(render(failedWithVideo, { latestVideo: LATEST })).toBe(render(failedWithVideo));
  });

  it("without latestVideo the output is unchanged", () => {
    for (const demo of [null, FAILED_NO_VIDEO]) {
      const html = render({ ...fixture(), demo });
      expect(html).not.toContain("The latest demo video");
      expect(html).not.toContain("The video above is from");
      expect(html).not.toContain("<video");
    }
  });

  it("a snapshot without the demo field shows no card even with latestVideo (O-4)", () => {
    const html = render(fixture(), { latestVideo: LATEST });
    expect(html).not.toContain("<video");
    expect(html).toBe(render(fixture()));
  });

  it("escapes the date in the src", () => {
    const c = card(render({ ...fixture(), demo: null }, { latestVideo: { date: `"><x`, recordedAt: LATEST.recordedAt } }));
    expect(c).toContain(`src="/demo/&quot;&gt;&lt;x.mp4"`);
    expect(c).not.toContain(`"><x`);
  });
});

describe("server: finding the latest earlier video", () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  /** One snapshot per date; a string value is written raw (a damaged file). */
  function dir(days: Record<string, Demo | null | string>): string {
    const d = mkdtempSync(join(tmpdir(), "dashboard-latest-video-"));
    dirs.push(d);
    for (const [date, demo] of Object.entries(days)) {
      const body = typeof demo === "string" ? demo : JSON.stringify({ ...fixture(), date, generatedAt: `${date}T12:00:00Z`, demo });
      writeFileSync(join(d, `${date}.json`), body);
    }
    return d;
  }
  const ok = (date: string, recordedAt = `${date}T22:40:00Z`): Demo => ({ ...SUCCESS, videoUrl: video(date), recordedAt });
  const get = async (days: Record<string, Demo | null | string>, url = "/") => {
    const app = await buildApp({ password: undefined, snapshotsDir: dir(days), now: () => new Date("2026-11-20T23:00:00Z") });
    const res = await app.inject({ method: "GET", url });
    await app.close();
    expect(res.statusCode).toBe(200);
    return card(res.body);
  };

  it("chooses the newest earlier playable video", async () => {
    const c = await get({ "2026-11-20": null, "2026-11-19": ok("2026-11-19"), "2026-11-18": ok("2026-11-18") });
    expect(c).toContain(`src="/demo/2026-11-19.mp4"`);
    expect(c).toContain("aria-label=\"The latest demo video\"");
    expect(c).toContain("The video above is from Thu, Nov 19 at 4:40 PM CST.");
    expect(c).not.toContain("2026-11-18");
  });

  it("skips non-playable and damaged earlier files", async () => {
    const c = await get({
      "2026-11-20": FAILED_NO_VIDEO,
      "2026-11-19": "{ not json",
      "2026-11-18": { ...FAILED_NO_VIDEO, videoUrl: "https://example.com/demo.mp4" },
      "2026-11-17": null,
      "2026-11-16": ok("2026-11-16"),
    });
    expect(c).toContain(`src="/demo/2026-11-16.mp4"`);
    expect(c).toContain("The video above is from Mon, Nov 16 at 4:40 PM CST.");
    expect(c.match(/<video/g)).toHaveLength(1);
  });

  it("no earlier video gives no player", async () => {
    const c = await get({ "2026-11-20": null, "2026-11-19": null, "2026-11-18": FAILED_NO_VIDEO });
    expect(c).not.toContain("<video");
    expect(c).not.toContain("The video above is from");
  });

  it("looks back at most 14 earlier days", async () => {
    const days: Record<string, Demo | null> = { "2026-11-20": null };
    for (let i = 1; i <= 14; i++) days[`2026-10-${String(31 - i).padStart(2, "0")}`] = null;
    days["2026-10-01"] = ok("2026-10-01");
    expect(await get(days)).not.toContain("<video");
  });

  it("an earlier day viewed by ?date= uses only videos older than that day", async () => {
    const c = await get({ "2026-11-20": ok("2026-11-20"), "2026-11-19": null, "2026-11-18": ok("2026-11-18") }, "/?date=2026-11-19");
    expect(c).toContain(`src="/demo/2026-11-18.mp4"`);
    expect(c).not.toContain("2026-11-20.mp4");
  });

  it("a day with its own playable video shows only its own", async () => {
    const c = await get({ "2026-11-20": ok("2026-11-20"), "2026-11-19": ok("2026-11-19") });
    expect(c).toContain(`src="/demo/2026-11-20.mp4"`);
    expect(c).not.toContain("The latest demo video");
  });
});
