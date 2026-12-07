import { loadConfig, type DashboardConfig } from "./config.ts";
import type { AppEvent, BoardItem, Demo, Progress, RequirementProgress, ShippedPr, Snapshot, Uptime, UsageCounts } from "./types.ts";

export const esc = (s: string | number | null | undefined) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * Config wording, word for word (P-1), made HTML-safe. An apostrophe stays raw so today's wording
 * renders as it always has; that is safe because every attribute in the page is double-quoted.
 */
export const cfg = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The design system's fonts, shared with the wiki. */
export const FONT_LINKS = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400;12..96,700;12..96,800&family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;700&display=swap">`;

/** The repo's own config, read once on first use. */
let defaultConfig: DashboardConfig | undefined;
const repoConfig = () => (defaultConfig ??= loadConfig());

const a = (url: string | null | undefined, text: string, cls = "") =>
  url ? `<a href="${esc(url)}"${cls ? ` class="${cls}"` : ""} target="_blank" rel="noopener">${esc(text)}</a>` : esc(text);

// An unparseable timestamp prints "unknown" rather than throwing, so every snapshot still renders (O-4).
// Some ICU versions put a narrow no-break space before AM/PM; print a plain space.
const fmt = (iso: string, tz: string, opts: Intl.DateTimeFormatOptions) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "unknown" : new Intl.DateTimeFormat("en-US", { timeZone: tz, ...opts }).format(d).replace(/[  ]/g, " ");
};
const time = (iso: string | null | undefined, tz: string) => (iso ? fmt(iso, tz, { hour: "numeric", minute: "2-digit", timeZoneName: "short" }) : "unknown");
const day = (iso: string | null | undefined, tz: string) => (iso ? fmt(iso, tz, { weekday: "short", month: "short", day: "numeric" }) : "unknown");
const when = (iso: string | null | undefined, tz: string) => (iso ? `${day(iso, tz)}, ${time(iso, tz)}` : "unknown");

/**
 * The sources this snapshot actually used, for the footer claim (#63, P-1, P-4), in a fixed order and
 * in the approved wording. A snapshot with none of the optional sources prints the original sentence (O-4).
 * Fixed text, so the apostrophe stays raw like the page's other fixed copy.
 */
function sourceList(s: Snapshot): string {
  const items = ["GitHub", "Render"];
  if (s.status.uptime !== undefined) items.push("UptimeRobot");
  if (s.appEvents !== undefined || s.usage !== undefined) items.push("the app's own records");
  items.push("a committed file");
  return `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
}

type Tone ="good" | "bad" | "warn" | "muted" | "star" | "plain";

function metric(label: string, value: string, tone: Tone, detail: string): string {
  return `<div class="metric">
    <span class="mono-label">${esc(label)}</span>
    <span class="metric-value tone-${tone}">${esc(value)}</span>
    <div class="metric-detail">${detail}</div>
  </div>`;
}

/** Uptime as a percentage, never rounded up (P-7): 99.96 reads 99.9%; only exactly 100 reads 100%. */
function uptimePercent(ratio: number): string {
  if (ratio === 100) return "100%";
  const floored = Math.floor(Number((ratio * 10).toPrecision(12))) / 10;
  // The precision guard can lift 99.99999999999 to 100; below 100 must never read as 100.
  return `${(floored >= 100 && ratio < 100 ? 99.9 : floored).toFixed(1)}%`;
}

/** Downtime in plain words, never rounded down (P-7): "under 1 min", "14 min", "2 h 1 min", "1 h". */
function downtime(seconds: number): string {
  if (seconds < 60) return "under 1 min";
  // Whole minutes (rounded up) once, then split, so 3599 s reads "1 h", never "60 min" or "1 h 60 min".
  const total = Math.ceil(seconds / 60);
  if (total < 60) return `${total} min`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** The app's uptime over the monitor's window (#2, D-1), linked to the monitor's status page (P-4). */
function uptimeMetric(u: Uptime): string {
  const label = `Uptime, ${u.days} ${u.days === 1 ? "day" : "days"}`;
  const source = a(u.url, "UptimeRobot");
  const st = u.stats;
  if (!st) return metric(label, "Unavailable", "muted", `${esc(u.unavailable)} · ${source}`);
  // Downtime is shown whenever the monitor reports any, even with no incident counted (P-7).
  const outages = st.incidents === 0
    ? (st.downtimeSeconds > 0 ? `${downtime(st.downtimeSeconds)} down` : "No outages")
    : `${st.incidents} ${st.incidents === 1 ? "outage" : "outages"}, ${downtime(st.downtimeSeconds)} down`;
  const tone: Tone = st.ratio >= 99 ? "good" : st.ratio >= 95 ? "warn" : "bad";
  return metric(label, uptimePercent(st.ratio), tone, `${esc(outages)} · ${source}`);
}

function statusStrip(s: Snapshot, stale: boolean): string {
  const { status, timezone: tz } = s;
  const h = status.health;
  const app = !h
    ? metric("The app", "Not checked", "muted", "No app address set yet")
    : metric("The app", h.ok ? "Up" : "Down", h.ok ? "good" : "bad",
        `${status.appUrl ? a(status.appUrl, "Open the app") + " · " : ""}${h.ok ? `answered in ${h.ms} ms` : esc(h.httpStatus ? `health check returned ${h.httpStatus}` : h.error)}`);

  const d = status.deploy;
  const live = d
    ? metric("Version live", d.commit?.slice(0, 7) ?? "unknown", d.status === "live" ? "star" : d.status.includes("fail") ? "bad" : "warn",
        `${a(d.commitUrl, d.commitMessage ?? "View commit")}<br>${d.status === "live" ? "Deployed" : esc(d.status.replace(/_/g, " "))} ${esc(when(d.finishedAt, tz))}`)
    : metric("Version live", "Unavailable", "muted", esc(status.deployUnavailable));

  const ci = status.ci;
  const tests = ci
    ? metric("Automated tests", ci.conclusion === "success" ? "Passing" : (ci.conclusion ?? "Unknown"), ci.conclusion === "success" ? "good" : "bad",
        `${a(ci.url, "Latest run on main")} · ${esc(when(ci.finishedAt, tz))}`)
    : metric("Automated tests", "Unavailable", "muted", "");

  const updated = metric("Last updated", time(s.generatedAt, tz).replace(/ [A-Z]{2,4}$/, ""), stale ? "bad" : "star", esc(`${day(s.generatedAt, tz)} · ${time(s.generatedAt, tz).split(" ").pop()}`));

  // Absent on older snapshots and with the module off: the strip stays exactly as it was (O-4).
  const uptime = status.uptime ? uptimeMetric(status.uptime) : "";
  return `<section class="strip${uptime ? " strip-uptime" : ""} gap-grid-segmented" aria-label="Status">${app}${uptime}${live}${tests}${updated}</section>`;
}

function sectionHead(n: string, label: string, title: string): string {
  return `<div class="section-head"><span class="section-label">${esc(n)} · ${esc(label)}</span><h2>${title}</h2></div>`;
}

function prRow(p: ShippedPr, tz: string, prTitleNote: string): string {
  const words = p.clientNote
    ? esc(p.clientNote)
    : `${esc(p.title)} <span class="tag" title="${cfg(prTitleNote)}">PR title</span>`;
  return `<li class="row">
    <span class="row-date"><span class="row-day">${esc(fmt(p.mergedAt, tz, { day: "numeric" }))}</span><span class="mono-label">${esc(fmt(p.mergedAt, tz, { month: "short" }))}</span></span>
    <span class="row-body"><span class="row-title">${words}</span><span class="mono-label">${esc(time(p.mergedAt, tz))}</span></span>
    ${a(p.url, `#${p.number} →`, "row-link btn-ghost")}
  </li>`;
}

function itemRow(i: BoardItem): string {
  const tags = [i.priority, i.kind].filter(Boolean).map((t) => `<span class="tag">${esc(t)}</span>`);
  if (i.fromClient) tags.push(`<span class="tag tag-star">Your request</span>`);
  return `<li class="item">${a(i.url, i.title)}<div class="item-meta"><span class="mono-label">#${i.number}</span> ${tags.join(" ")}</div></li>`;
}

/** Only http(s) addresses may become a src or href; anything else is dropped (P-4, P-6). */
const httpUrl = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url) ? url : null);

const RELEASE_ASSET_PATH = /^\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/[^/]+\.mp4$/;

/**
 * The one rule for "this demo has a playable video" (#18, P-6), shared with the server's /demo route:
 * an https GitHub Release .mp4 asset on github.com itself (no other host, port or credentials).
 * The page draws the player only when this holds; the server fetches only such a URL.
 */
export function demoVideoSource(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "github.com" && u.port === "" && !u.username && !u.password && RELEASE_ASSET_PATH.test(u.pathname);
  } catch {
    return false;
  }
}

/** YYYY-MM-DD of `d` in `tz`, to compare with Snapshot.date. */
const calendarDate = (d: Date, tz: string) => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
};

// Approved wording (#6, #23, #22, #28), word for word.
function demoText(d: Demo, tz: string): string {
  // Scheduled runs only; absent on manual runs and older snapshots (O-4).
  const late = d.planned?.late === true ? `\n    <p class="quiet">${esc(`Recorded later than planned (planned ${time(d.planned.at, tz)}).`)}</p>` : "";
  if (d.outcome === "success") {
    const sha = d.version ? d.version.slice(0, 7) : "unknown";
    return `<p class="quiet">${esc("A short video of the live app each day, with the tutor catching a planned mistake.")}</p>
    <p class="quiet">${esc(`Recorded ${day(d.recordedAt, tz)} at ${time(d.recordedAt, tz)} on the live app, version `)}${a(httpUrl(d.versionUrl), sha)}.</p>${late}`;
  }
  const step = d.step === null ? null : d.step.startsWith("the ") ? d.step.slice(4) : d.step;
  const sentence = step === null ? "Today's demo failed." : `Today's demo failed at the ${step} step.`;
  // Only when demoCard draws the player (#28): same check, so the sentence never points at nothing.
  const from = demoVideoSource(d.videoUrl) ? `\n    <p class="quiet">${esc(`The video above is from ${day(d.recordedAt, tz)} at ${time(d.recordedAt, tz)}.`)}</p>` : "";
  return `<p class="demo-failed">${esc(sentence)} ${a(httpUrl(d.run.url), d.run.label)}</p>${from}${late}`;
}

/**
 * The evening demo card (#6, D-6). Only rendered when the snapshot carries the demo field (O-4).
 * When the day has no playable video of its own, `latest` (found by the server in an earlier
 * committed snapshot, #41) is shown after the day's text, with the dated sentence directly below it.
 */
function demoCard(s: Snapshot, isToday: boolean, latest?: LatestVideo): string {
  const d = s.demo;
  let body: string;
  if (!d) {
    // Snapshots from before #29 carry no demoPlannedAt and keep the old sentence (O-4).
    const notYet = s.demoPlannedAt == null
      ? "Today's demo hasn't run yet. It runs each evening."
      : `Demos are scheduled to run every day at ${time(s.demoPlannedAt, s.timezone)}.`;
    body = `<p class="quiet">${esc(isToday ? notYet : "No demo ran this day.")}</p>`;
  } else {
    // The server serves the file itself with headers iOS will play (#18); the GitHub URL stays server-side.
    const video = demoVideoSource(d.videoUrl)
      ? `<video class="demo-video" src="${esc(`/demo/${s.date}.mp4`)}" controls preload="metadata" playsinline aria-label="${esc("Today's demo video")}"></video>`
      : "";
    body = `${video}${demoText(d, s.timezone)}`;
  }
  if (latest && !demoVideoSource(d?.videoUrl)) {
    // Approved wording (#28), word for word; "above" holds because the player comes directly before it.
    body += `<video class="demo-video" src="${esc(`/demo/${latest.date}.mp4`)}" controls preload="metadata" playsinline aria-label="${esc("The latest demo video")}"></video>`
      + `<p class="quiet">${esc(`The video above is from ${day(latest.recordedAt, s.timezone)} at ${time(latest.recordedAt, s.timezone)}.`)}</p>`;
  }
  return `<div class="card pane demo"><h3>${esc("Today's demo video")}</h3>${body}</div>`;
}

function shipped(s: Snapshot, isToday: boolean, prTitleNote: string, latest?: LatestVideo): string {
  const d = s.digest;
  const tz = s.timezone;
  const today = d.shippedToday.length
    ? `<ul class="rows">${d.shippedToday.map((p) => prRow(p, tz, prTitleNote)).join("")}</ul>`
    : `<p class="quiet">Nothing new went live in the last 24 hours. Quiet days are usually testing and groundwork; what's in progress is listed below.</p>`;
  const week = d.shippedThisWeek.length
    ? `<details class="fold"${d.shippedToday.length ? "" : " open"}><summary><span class="mono-label">Earlier this week</span> <span class="count">${d.shippedThisWeek.length}</span></summary><ul class="rows">${d.shippedThisWeek.map((p) => prRow(p, tz, prTitleNote)).join("")}</ul></details>`
    : "";
  return `<section class="block">${sectionHead("01", "Shipped", "What went <em>live</em>")}${today}${week}${s.demo === undefined ? "" : demoCard(s, isToday, latest)}</section>`;
}

/** Only https addresses become an event's commit link (P-4); anything else prints as plain text. */
const httpsUrl = (url: string | null | undefined) => (url && /^https:\/\//i.test(url) ? url : null);

/** How many events show before the earlier ones fold away. */
const EVENTS_SHOWN = 12;

// Approved wording (#20), word for word. The event code is never printed (D-8).
function eventRow(e: AppEvent, tz: string): string {
  const latency = typeof e.latencyMs === "number" && Number.isFinite(e.latencyMs) ? ` · ${esc(`${(e.latencyMs / 1000).toFixed(1)} s`)}` : "";
  const commit = typeof e.commit === "string" && e.commit ? ` · ${a(httpsUrl(e.commitUrl), e.commit.slice(0, 7))}` : "";
  return `<li class="event">${esc(time(e.at, tz))} · ${esc(e.label)}${latency}${commit}</li>`;
}

/** What the app did (#20, D-8). Only rendered when the snapshot carries appEvents (O-4). */
function appEvents(s: Snapshot, n: string): string {
  const ae = s.appEvents!;
  const tz = s.timezone;
  const list = (es: AppEvent[]) => `<ul class="events">${es.map((e) => eventRow(e, tz)).join("")}</ul>`;
  let body: string;
  if (Array.isArray(ae.events)) {
    const events = ae.events;
    const earlier = events.slice(0, Math.max(0, events.length - EVENTS_SHOWN));
    const shown = events.slice(earlier.length);
    // With unworded events the record isn't empty, so the no-events line would be untrue (P-7).
    body = events.length
      ? `${earlier.length ? `<details class="fold"><summary><span class="mono-label">${esc(`${earlier.length} earlier ${earlier.length === 1 ? "event" : "events"}`)}</span></summary>${list(earlier)}</details>` : ""}${list(shown)}`
      : ae.unworded > 0 ? "" : `<p class="quiet">${esc(`No events recorded up to ${time(ae.checkedAt, tz)}.`)}</p>`;
  } else {
    body = `<p class="quiet">${esc(`The app's event record isn't available: ${ae.unavailable ?? "unknown"}`)}</p>`;
  }
  const unworded = typeof ae.unworded === "number" && ae.unworded > 0
    ? `<p class="quiet">${esc(`${ae.unworded} ${ae.unworded === 1 ? "event" : "events"} couldn't be shown: their client wording hasn't been written yet.`)}</p>`
    : "";
  return `<section class="block app-events">${sectionHead(n, "In the app", "What the app <em>did</em>")}${body}${unworded}<p class="fine">${esc(`Recorded by the app · checked ${time(ae.checkedAt, tz)}`)}</p></section>`;
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/**
 * USD rounded half up to the cent. x * 100 is first cut to 12 significant digits, so binary noise
 * doesn't decide the cent (1.005 * 100 is 100.49999999999999 in floating point; this gives 1.01).
 */
const cents = (x: number) => Math.round(Number((x * 100).toPrecision(12))) / 100;
/** USD for display (#7): `rounded` is in cents; `raw` above 0 that rounds to 0 is "under $0.01"; 0 is "$0.00". */
const usd = (rounded: number, raw: boolean) =>
  rounded === 0 && raw ? "under $0.01" : `$${rounded.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** A latency in ms: "2.1 s", "640 ms", with the unit chosen on the rounded ms; null means there were no replies. */
const latency = (ms: unknown) => {
  if (ms === null) return "No replies";
  if (!finite(ms)) return "unknown";
  const whole = Math.round(ms);
  return whole < 1000 ? `${whole} ms` : `${(ms / 1000).toFixed(1)} s`;
};
/**
 * The app prices a model missing from its price list at 0 without saying so, so AI requests with no
 * spend are not a real zero: that part's cost is unknown (#7, P-2).
 */
const notPriced = (c: UsageCounts) => finite(c.claude?.requests) && c.claude.requests > 0 && c.claude.spendUsd === 0;
const count = (n: unknown) => (finite(n) ? Math.round(n).toLocaleString("en-US") : "unknown");
/** The total of the app's error counts; the codes themselves are never shown (P-7). */
const errorTotal = (c: UsageCounts) => Object.values(c.errors ?? {}).reduce((t, n) => t + (finite(n) ? n : 0), 0);

/** The app's usage and AI cost for one UTC day (#7, D-7). Only rendered when the snapshot carries usage (O-4). */
function usage(s: Snapshot, n: string): string {
  const u = s.usage!;
  const tz = s.timezone;
  const checked = `<p class="fine">${esc(`Counted by the app · checked ${time(u.checkedAt, tz)}`)}</p>`;
  const head = sectionHead(n, "Running costs", "What the app <em>cost</em>");
  const st = u.stats;
  if (!st) {
    // Never zeros in place of missing numbers (P-2). The fetcher's reason is a whole sentence: printed alone.
    return `<section class="block usage">${head}<p class="quiet">${esc(u.unavailable ?? "Unavailable")}</p>${checked}</section>`;
  }
  const p = st.player;
  const playerUsd = p.claude?.spendUsd;
  const demoUsd = st.demo?.claude?.spendUsd;
  // Each part is rounded to the cent first and the total is the sum of the rounded parts, so the split adds up.
  let value: string;
  let tone: Tone = "star";
  let split: string;
  if (notPriced(p) || (st.demo && notPriced(st.demo))) {
    // A partial total would understate the bill, so no dollar figure at all (P-2, P-7).
    value = "Not priced";
    tone = "plain";
    split = "The app used AI on this day but has no price for the model it used, so the cost can't be shown.";
  } else if (finite(playerUsd) && finite(demoUsd)) {
    const pc = cents(playerUsd);
    const dc = cents(demoUsd);
    value = usd(cents(pc + dc), playerUsd > 0 || demoUsd > 0);
    split = `${usd(pc, playerUsd > 0)} from people using the app · ${usd(dc, demoUsd > 0)} from the dashboard's daily demo`;
  } else {
    value = "unknown";
    tone = "plain";
    split = "unknown";
  }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(st.date) ? fmt(`${st.date}T00:00:00Z`, "UTC", { month: "short", day: "numeric" }) : "unknown";
  const errors = errorTotal(p);
  const prices = httpsUrl(u.pricesUrl);
  return `<section class="block usage">
    ${head}
    <div class="usage-lead">
      <span class="mono-label">${esc("AI cost")}</span>
      <span class="metric-value big tone-${tone}">${esc(value)}</span>
      <span class="mono-label">${esc(`${date} (UTC day)`)}</span>
      <p class="quiet">${esc(split)}</p>
    </div>
    <p class="mono-label sub">${esc("People using the app")}</p>
    <div class="usage-figures gap-grid-segmented">${[
      metric("Games started", count(p.gamesStarted), "plain", ""),
      metric("Tutor replies", count(p.tutorReplies), "plain", ""),
      metric("Typical reply time", latency(p.tutorLatencyMs?.p50), "plain", ""),
      metric("Slowest replies (95th percentile)", latency(p.tutorLatencyMs?.p95), "plain", ""),
      metric("Errors", count(errors), errors > 0 ? "bad" : "plain", ""),
    ].join("")}</div>
    <p class="fine">${esc("AI cost is the app's own estimate: the tokens each request used, priced per model")}${prices ? ` (${a(prices, "prices")})` : ""}${esc(". It isn't an invoice.")}</p>
    ${checked}
  </section>`;
}

function work(s: Snapshot, n: string): string {
  const d = s.digest;
  const needs = d.needsYou.length
    ? `<ul class="items">${d.needsYou.map(itemRow).join("")}</ul>`
    : `<p class="quiet">Nothing needs a decision from you today.</p>`;
  const handling = [...d.inProgress, ...d.upNext];
  return `<section class="block">
    ${sectionHead(n, "The work", "Who's <em>holding</em> what")}
    <div class="split">
      <div class="card pane ${d.needsYou.length ? "pane-needs" : ""}">
        <span class="card-index">For you</span>
        <h3>Needs a decision from you</h3>
        ${needs}
      </div>
      <div class="card pane">
        <span class="card-index">For us</span>
        <h3>We're handling it</h3>
        ${d.inProgress.length ? `<p class="mono-label sub">In progress</p><ul class="items">${d.inProgress.map(itemRow).join("")}</ul>` : ""}
        ${d.upNext.length ? `<p class="mono-label sub">Up next</p><ul class="items">${d.upNext.map(itemRow).join("")}</ul>` : ""}
        ${handling.length ? "" : `<p class="quiet">The work queue is empty.</p>`}
        <p class="pane-foot">${a(d.boardUrl, "See the full project board", "btn-ghost")}</p>
      </div>
    </div>
  </section>`;
}

/** Progress vs plan (D-3). Only rendered when the snapshot carries progress (#49, O-4). */
function progress(s: Snapshot, p: Progress, n: string, promises?: RenderOptions["promiseLinks"]): string {
  const pct = (n: number) => (p.total ? (100 * n) / p.total : 0);
  const groups = [...new Set(p.requirements.map((r) => r.group))];
  const repoUrl = `https://github.com/${s.repo}`;
  const everyBuildingIssueDone = p.rule === "every-building-issue-done";
  const everyIssueDone = p.rule === "every-issue-done" || everyBuildingIssueDone;
  const row = (r: RequirementProgress) => {
    const mark = r.state === "shipped" ? "●" : r.state === "in-progress" ? "◐" : "○";
    // Evidence matches the rule that decided the state: done board issues under "every-issue-done" and
    // "every-building-issue-done" (#43), merged PRs for older snapshots (P-1, O-4).
    const done = everyIssueDone ? (r.doneIssues ?? []) : r.prs;
    const path = everyIssueDone ? "issues" : "pull";
    const refs = [
      ...done.slice(0, 3).map((n) => a(`${repoUrl}/${path}/${n}`, `#${n}`)),
      ...(done.length > 3 ? [`<span class="mono-label">+${done.length - 3}</span>`] : []),
      // Closed on GitHub but not Done on the board reads "closed"; without closedIssues (older snapshots) every ref reads "open" (#14, O-4).
      // Closed-not-Done issues come first so one is never hidden inside +k behind open ones (P-7).
      ...[...r.openIssues.filter((n) => r.closedIssues?.includes(n)), ...r.openIssues.filter((n) => !r.closedIssues?.includes(n))].slice(0, 2).map((n) => a(`${repoUrl}/issues/${n}`, `#${n} ${r.closedIssues?.includes(n) ? "closed" : "open"}`)),
      ...(r.openIssues.length > 2 ? [`<span class="mono-label">+${r.openIssues.length - 2}</span>`] : []),
    ].join(" ");
    const promise = (promises?.get(r.id) ?? []).map((slug) => ` <a href="/wiki/${esc(slug)}" class="promise-link">Promise</a>`).join("");
    return `<li class="req ${r.state}"><span class="mark" aria-hidden="true">${mark}</span><span>${esc(r.label)} <span class="rid">${esc(r.id)}</span>${promise}</span><span class="refs">${refs}</span></li>`;
  };
  const group = (g: string) => {
    const rs = p.requirements.filter((r) => r.group === g);
    const done = rs.filter((r) => r.state === "shipped").length;
    return `<details class="fold group"><summary><span class="group-name">${esc(g)}</span><span class="count">${done}/${rs.length}</span></summary><ul class="reqs">${rs.map(row).join("")}</ul></details>`;
  };
  return `<section class="block">
    ${sectionHead(n, "Progress", "Against the <em>plan</em>")}
    <div class="progress-head">
      <div><span class="metric-value big">${p.shipped}<span class="of">/${p.total}</span></span><span class="mono-label">Planned features with shipped work</span></div>
      <div class="progress-side">
        <div class="bar" role="img" aria-label="${p.shipped} of ${p.total} shipped, ${p.inProgress} in progress">
          <span class="bar-shipped" style="width:${pct(p.shipped)}%"></span><span class="bar-inprog" style="width:${pct(p.inProgress)}%"></span>
        </div>
        <p class="legend"><span class="key key-shipped"></span>${p.shipped} shipped <span class="key key-inprog"></span>${p.inProgress} in progress <span class="key"></span>${p.total - p.shipped - p.inProgress} not started</p>
        <p class="fine">${everyBuildingIssueDone
          ? "A feature counts as done once every issue that builds it is marked Done on the project board. Issues that only mention it don't count. If new work is added to a done feature, it goes back to in progress."
          : everyIssueDone
          ? "A feature counts as done once every issue for it is marked Done on the project board. If new work is added to a done feature, it goes back to in progress."
          : "A feature counts once a released change names it. Some will still have more to come."}</p>
      </div>
    </div>
    <div class="groups">${groups.map(group).join("")}</div>
  </section>`;
}

const COUNT_WORDS = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

/**
 * The config's upcoming cards (#48, K-1), in order. A card marked untilSnapshotHas "demo" leaves once
 * the snapshot carries the demo field, because the demo card then lives in Shipped (#6); one marked
 * "usage" leaves once it carries usage, even unavailable, because that feature has shipped (#7). With no card
 * shown the section is left out (empty string) and takes no section number.
 */
function comingNext(s: Snapshot, num: () => string, upcoming: DashboardConfig["page"]["upcoming"]): string {
  const issue = (n: number) => a(`https://github.com/${s.repo}/issues/${n}`, `#${n}`);
  const shown = upcoming.filter((c) => !(
    (c.untilSnapshotHas === "demo" && s.demo !== undefined) || (c.untilSnapshotHas === "usage" && s.usage !== undefined)
  ));
  if (shown.length === 0) return "";
  const count = COUNT_WORDS[shown.length - 1] ?? String(shown.length);
  const heading = `${count} more <em>${shown.length === 1 ? "window" : "windows"}</em> in`;
  const cards = shown
    .map((c) => `      <div class="card pane soon"><span class="card-index">${cfg(c.label)}</span><h3>${cfg(c.title)}</h3><p class="quiet">${cfg(c.text)} Being built in ${issue(c.issue)}.</p></div>\n`)
    .join("");
  return `
    <section class="block">
    ${sectionHead(num(), "Coming next", heading)}
    <div class="split">
${cards}    </div>
  </section>`;
}

/** Set when the requested day's file could not be opened and an earlier day is shown instead (#10). */
export interface RenderNotice {
  failedDate: string;
}

/** The most recent earlier snapshot with a playable demo video (#41): its date and Demo.recordedAt. */
export interface LatestVideo {
  date: string;
  recordedAt: string;
}

export interface RenderOptions {
  /** The current time. Without it the page is never marked stale. */
  now?: Date;
  /** True when the request named an older day than the newest (?date=): viewing history on purpose is never stale. */
  requestedDate?: boolean;
  /** Shown in the demo card only when the rendered snapshot has no playable video of its own (#41, D-6). */
  latestVideo?: LatestVideo;
  /** The dashboard config (#48, K-1). Absent: the repo's own dashboard.config.json. */
  config?: DashboardConfig;
  /** Requirement ID to the slugs of its wiki pages (#74, D-3). Absent: no row links to the wiki. */
  promiseLinks?: ReadonlyMap<string, readonly string[]>;
}

/** Strictly more than 26 hours: two missed runs of the twice-daily Snapshot Action (#3). */
const STALE_MS = 26 * 3600 * 1000;

/** True when the default view shows a snapshot generated more than 26 hours before `now`. */
function isStale(s: Snapshot, opts: RenderOptions): boolean {
  if (!opts.now || opts.requestedDate) return false;
  return opts.now.getTime() - Date.parse(s.generatedAt) > STALE_MS;
}

export function renderPage(s: Snapshot, history: string[], isLatest: boolean, notice?: RenderNotice, opts: RenderOptions = {}): string {
  const tz = s.timezone;
  // A snapshot without a real generation time cannot be dated; the server treats it as damaged (#10).
  if (Number.isNaN(Date.parse(s.generatedAt))) throw new Error("snapshot generatedAt is not a valid timestamp");
  const stale = isStale(s, opts);
  // Approved wording (#3), word for word.
  const staleBand = stale
    ? `<p class="stale" role="alert">${esc(`This page hasn't updated since ${fmt(s.generatedAt, tz, { weekday: "long" })} ${fmt(s.generatedAt, tz, { hour: "numeric", minute: "2-digit", hour12: true })}. We're looking into it.`)}</p>`
    : "";
  const longDate = fmt(s.generatedAt, tz, { weekday: "long", month: "long", day: "numeric" });
  const hist = history
    .slice(0, 14)
    .map((d) => (d === s.date ? `<span class="hist-current">${esc(d)}</span>` : `<a href="/?date=${esc(d)}">${esc(d)}</a>`))
    .join("");
  const config = opts.config ?? repoConfig();
  const { repo: dashRepo, branch: dashBranch } = config.dashboard;
  const project = cfg(config.project.name);
  const wiki = config.modules.wiki === true;
  // Shipped is 01; the sections after it are numbered in render order, so an optional one shifts the rest.
  let section = 1;
  const num = () => String(++section).padStart(2, "0");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${project} · Daily status</title>
<meta name="theme-color" content="#161228">
${FONT_LINKS}
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/style.css">
</head>
<body>
<header class="topbar">
  <div class="container topbar-inner">
    <img src="/logo.svg" alt="FortyAU" class="logo" width="88" height="21">
    <span class="mono-label topbar-title">Client status</span>${wiki ? `
    <a href="/wiki" class="mono-label topbar-link">The wiki</a>` : ""}
    <span class="mono-label topbar-time">Updated ${esc(time(s.generatedAt, tz))}</span>
  </div>
</header>
<main>
  <section class="hero glow">
    <div class="container">
      ${staleBand}
      <span class="section-label">${project} · ${esc(longDate)}</span>
      <h1>The build, <em>today</em>.</h1>
      <p class="lede">What's live, what changed, and what needs you. Every line links to where it came from.</p>
      ${notice
        ? `<p class="old">The status saved for ${esc(notice.failedDate)} could not be opened, so this shows ${esc(s.date)}, the most recent healthy file. ${a(`https://github.com/${dashRepo}/blob/${dashBranch}/snapshots/${notice.failedDate}.json`, "damaged file")}</p>`
        : isLatest ? "" : `<p class="old">You're looking at ${esc(s.date)}. <a href="/">See today</a></p>`}
      ${statusStrip(s, stale)}
    </div>
  </section>
  <div class="container">
    ${shipped(s, opts.now ? calendarDate(opts.now, tz) === s.date : isLatest, config.page.prTitleNote, opts.latestVideo)}${s.appEvents === undefined ? "" : `
    ${appEvents(s, num())}`}${s.usage === undefined ? "" : `
    ${usage(s, num())}`}
    ${work(s, num())}${s.progress === undefined ? "" : `
    ${progress(s, s.progress, num(), wiki ? opts.promiseLinks : undefined)}`}${comingNext(s, num, config.page.upcoming)}
  </div>
</main>
<footer class="footer">
  <div class="container footer-inner">
    <div class="footer-claim">
      <img src="/logo.svg" alt="FortyAU" class="logo" width="88" height="21">
      <p>Every fact on this page is copied from ${sourceList(s)}. <em>Nothing here is written by AI.</em></p>
    </div>
    <div class="footer-meta">
      <p class="mono-label">Source</p>
      <p>${a(`https://github.com/${dashRepo}/blob/${dashBranch}/snapshots/${s.date}.json`, "This day's raw data")}${s.run ? ` · ${a(s.run.url, s.run.label)}` : ""}${s.glossarySource ? ` · ${a(s.glossarySource.url, "Feature wording")}` : ""}</p>
      <p class="fine">Generated ${esc(when(s.generatedAt, tz))}</p>
    </div>
    ${history.length > 1 ? `<div class="footer-meta"><p class="mono-label">Earlier days</p><p class="history">${hist}</p></div>` : ""}
  </div>
</footer>
<div class="grain" aria-hidden="true"></div>
</body>
</html>`;
}
