/**
 * What the app did on the snapshot's date (#20, D-8, FR-31), from the app's event feed at config.events.path
 * (chess-tutor: GET /ops/events).
 * The feed is per UTC day; the snapshot's day is local (Snapshot.timezone), so the up to two UTC days
 * that overlap it are read and the events whose `at` falls on the local day are kept. Wording comes
 * only from glossary.json `events` (P-1); an event without wording is counted, never shown as a code
 * (P-7). Any failure gives events null and one plain sentence (P-2). Never throws. The token is only
 * ever put in the Authorization header: no message here mentions it or echoes a response (P-6).
 */
import type { AppEvent, AppEvents } from "../types.ts";
import type { Glossary } from "./progress.ts";

export interface AppEventsInput {
  appUrl: string | null;
  path: string; // the feed's path on the app, from config.events.path (#49, K-2)
  token: string | undefined;
  repo: string; // owner/name, for deploy commit links
  date: string; // YYYY-MM-DD, the snapshot's local date
  timezone: string; // IANA zone of `date`
  glossary: Glossary;
  now?: Date;
}

const TIMEOUT_MS = 30_000;
const DAY_MS = 86_400_000;
// The app judges "future" by its own clock: just after 00:00Z it can still call the runner's today future.
const SKEW_MS = 10 * 60_000;
const SHA = /^[0-9a-f]{40}$/;
const UNREADABLE = "The app's event feed sent something the dashboard could not read.";

class FeedError extends Error {}

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The UTC days (YYYY-MM-DD) that overlap `date` in `timezone` and are not after today's UTC date. */
function daysToRead(localDate: (ms: number) => string, date: string, now: Date): string[] {
  const noon = Date.parse(`${date}T12:00:00Z`);
  const today = utcDay(now.getTime());
  const days: string[] = [];
  for (const delta of [-DAY_MS, 0, DAY_MS]) {
    const start = Date.parse(`${utcDay(noon + delta)}T00:00:00Z`);
    // Local date never decreases as time moves on, so the UTC day overlaps when it starts on or
    // before the local day and ends on or after it.
    if (localDate(start) <= date && localDate(start + DAY_MS - 1) >= date) days.push(utcDay(start));
  }
  return days.filter((d) => d <= today);
}

interface RawEvent {
  at: string;
  code: string;
  demo: boolean;
  latencyMs?: unknown;
  commit?: unknown;
}

async function readDay(appUrl: string, path: string, token: string, day: string, now: Date): Promise<RawEvent[]> {
  const url = new URL(path, appUrl);
  url.searchParams.set("date", day);
  let res: Response;
  try {
    res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    const name = (err as { name?: unknown } | null)?.name;
    throw new FeedError(name === "TimeoutError" ? "The app's event feed did not answer within 30 seconds." : "The app's event feed could not be reached.");
  }
  if (res.status === 404) throw new FeedError("The app's event feed is switched off.");
  if (res.status === 401) throw new FeedError("The app did not accept the dashboard's access to its event feed.");
  // 400 for the runner's today within 10 minutes of its 00:00Z: the app's clock is behind and still
  // calls the day future, so it can hold no events yet. Read as empty. Any other 400 is an error.
  if (res.status === 400 && day === utcDay(now.getTime())) {
    const sinceMidnight = now.getTime() - Date.parse(`${day}T00:00:00Z`);
    if (sinceMidnight >= 0 && sinceMidnight < SKEW_MS) return [];
  }
  if (!res.ok) throw new FeedError(`The app's event feed answered with an error (HTTP ${res.status}).`);
  let parsed: unknown;
  try {
    parsed = await res.json();
  } catch {
    throw new FeedError(UNREADABLE);
  }
  const doc = (parsed ?? {}) as { version?: unknown; events?: unknown };
  if (doc.version !== 1 || !Array.isArray(doc.events)) throw new FeedError(UNREADABLE);
  for (const e of doc.events as unknown[]) {
    const ev = (e ?? {}) as Record<string, unknown>;
    if (typeof ev.at !== "string" || Number.isNaN(Date.parse(ev.at)) || typeof ev.code !== "string" || typeof ev.demo !== "boolean") throw new FeedError(UNREADABLE);
  }
  return doc.events as RawEvent[];
}

export async function fetchAppEvents(input: AppEventsInput): Promise<AppEvents> {
  const checkedAt = new Date().toISOString();
  const unavailable = (reason: string): AppEvents => ({ checkedAt, events: null, unavailable: reason, unworded: 0 });
  try {
    const { appUrl, path, token, repo, date, timezone, glossary } = input;
    if (!appUrl) return unavailable("The app's address is not known, so its events could not be read.");
    if (!token) return unavailable("The app's event feed is not connected yet (no access token set).");

    let format: Intl.DateTimeFormat;
    try {
      format = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
    } catch {
      return unavailable("The dashboard's time zone is not known, so the app's events could not be matched to the day.");
    }
    const localDate = (ms: number) => format.format(new Date(ms));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T12:00:00Z`))) {
      return unavailable("The snapshot's date is not a real date, so the app's events could not be matched to it.");
    }

    const now = input.now ?? new Date();
    const days = daysToRead(localDate, date, now);
    const results = await Promise.allSettled(days.map((d) => readDay(appUrl, path, token, d, now)));
    // Any day that failed makes the whole feed unavailable: a partial day is never shown as complete.
    // The first requested day's reason wins, so the message doesn't depend on which answered first.
    for (const r of results) {
      if (r.status === "rejected") return unavailable(r.reason instanceof FeedError ? r.reason.message : "The app's event feed could not be read.");
    }

    const labels = new Map<string, string>();
    for (const e of glossary.events ?? []) {
      if (typeof e?.code === "string" && typeof e.label === "string" && e.label.length > 0 && !labels.has(e.code)) labels.set(e.code, e.label);
    }

    const raw = results
      .flatMap((r) => (r.status === "fulfilled" ? r.value : []))
      .filter((e) => !e.demo && localDate(Date.parse(e.at)) === date)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

    const events: AppEvent[] = [];
    let unworded = 0;
    for (const e of raw) {
      const label = labels.get(e.code);
      if (label === undefined) {
        unworded++;
        continue;
      }
      const event: AppEvent = { at: e.at, code: e.code, label };
      if (e.code === "tutor.reply" && typeof e.latencyMs === "number" && Number.isFinite(e.latencyMs)) event.latencyMs = e.latencyMs;
      if (e.code === "deploy.live" && typeof e.commit === "string") {
        event.commit = e.commit;
        if (SHA.test(e.commit)) event.commitUrl = `https://github.com/${repo}/commit/${e.commit}`;
      }
      events.push(event);
    }
    return { checkedAt, events, unavailable: null, unworded };
  } catch {
    return unavailable("The app's event feed could not be read.");
  }
}
