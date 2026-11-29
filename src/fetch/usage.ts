/**
 * The app's usage and AI cost for one whole UTC day (#7, D-7, FR-29), from the app's daily stats at
 * config.usage.path (chess-tutor: GET /ops/daily-stats?date=YYYY-MM-DD, DailyStats version 1).
 * The day is the calendar day before the snapshot's local date (see usageDay), passed explicitly so
 * the snapshot records exactly what it asked for, and every rebuild of a date asks the same day (P-5). Only the fields the contract (src/types.ts UsageStats) declares are copied; the
 * numbers pass through as the app sent them (P-1). Any failure gives stats null and one plain sentence
 * (P-2). Never throws. The token is only ever put in the Authorization header: no message here
 * mentions it or echoes a response (P-6).
 */
import type { DashboardConfig } from "../config.ts";
import type { Usage, UsageCounts, UsageStats } from "../types.ts";

export interface UsageInput {
  appUrl: string | null;
  path: string; // the stats path on the app, from config.usage.path
  token: string | undefined;
  pricesUrl: string | null; // usagePricesUrl(config)
  date: string; // YYYY-MM-DD, the snapshot's local date (Snapshot.date)
  now: Date;
}

const TIMEOUT_MS = 30_000;
const DAY_MS = 86_400_000;
const UNREADABLE = "The app's usage numbers came back in a form the dashboard could not read.";

/** The most recent whole UTC day before `now`: the UTC calendar day of now - 24 h. */
/**
 * The UTC day whose usage a snapshot for local `date` shows: the calendar day before `date`, so any
 * rebuild of the same date, morning or evening, asks the same day (P-5). That day must have ended in
 * UTC by `now`; east of UTC early in the local day it has not, and the UTC day of (now - 24 h) is used.
 */
export function usageDay(date: string, now: Date): string {
  const fallback = new Date(now.getTime() - DAY_MS).toISOString().slice(0, 10);
  const start = Date.parse(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(start)) return fallback;
  const before = new Date(start - DAY_MS).toISOString().slice(0, 10);
  // `before` ends at `date` 00:00Z.
  return start > now.getTime() ? fallback : before;
}

/** Where the per-model prices behind spendUsd live in the app repo (P-4); null when not configured. */
export function usagePricesUrl(config: DashboardConfig): string | null {
  const pricing = config.usage?.pricing;
  return pricing ? `https://github.com/${config.app.repo}/blob/${config.app.branch}/${pricing}` : null;
}

class Unreadable extends Error {}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function count(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Unreadable();
  return v;
}
const countOrNull = (v: unknown): number | null => (v === null ? null : count(v));
function object(v: unknown): Record<string, unknown> {
  if (!isObject(v)) throw new Unreadable();
  return v;
}

function counts(v: unknown): UsageCounts {
  const c = object(v);
  const latency = object(c.tutorLatencyMs);
  // Keys kept as sent; fromEntries makes each one an own property, whatever its name.
  const errors: Record<string, number> = Object.fromEntries(Object.entries(object(c.errors)).map(([code, n]) => [code, count(n)]));
  const claude = object(c.claude);
  return {
    gamesStarted: count(c.gamesStarted),
    tutorReplies: count(c.tutorReplies),
    tutorLatencyMs: { p50: countOrNull(latency.p50), p95: countOrNull(latency.p95) },
    errors,
    claude: {
      requests: count(claude.requests),
      inputTokens: count(claude.inputTokens),
      outputTokens: count(claude.outputTokens),
      cacheReadInputTokens: count(claude.cacheReadInputTokens),
      cacheCreationInputTokens: count(claude.cacheCreationInputTokens),
      spendUsd: count(claude.spendUsd),
    },
  };
}

/** Copies a version 1 DailyStats for `day` into UsageStats, or throws Unreadable. */
function parseStats(v: unknown, day: string): UsageStats {
  const doc = object(v);
  if (doc.version !== 1 || doc.date !== day || typeof doc.generatedAt !== "string") throw new Unreadable();
  return { version: 1, date: day, generatedAt: doc.generatedAt, player: counts(doc.player), demo: counts(doc.demo) };
}

export async function fetchUsage(input: UsageInput): Promise<Usage> {
  const { appUrl, path, token, pricesUrl, date, now } = input;
  const checkedAt = now.toISOString();
  const unavailable = (reason: string): Usage => ({ checkedAt, stats: null, unavailable: reason, pricesUrl });
  try {
    if (!appUrl) return unavailable("The app's address is not known, so its usage numbers could not be read.");
    if (!token || token.trim() === "") return unavailable("The dashboard's access to the app's usage numbers is not set up.");

    const day = usageDay(date, now);
    const url = new URL(path, appUrl);
    url.searchParams.set("date", day);
    let res: Response;
    try {
      res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
      const name = (err as { name?: unknown } | null)?.name;
      return unavailable(name === "TimeoutError" ? "The app's usage numbers did not answer within 30 seconds." : "The app's usage numbers could not be reached.");
    }
    if (res.status === 404) return unavailable("The app's usage numbers are switched off.");
    if (res.status === 401) return unavailable("The app did not accept the dashboard's access to its usage numbers.");
    if (res.status === 503) return unavailable("The app's usage records are not set up.");
    if (!res.ok) return unavailable(`The app's usage numbers answered with an error (HTTP ${res.status}).`);

    let parsed: unknown;
    try {
      parsed = await res.json();
    } catch {
      return unavailable(UNREADABLE);
    }
    try {
      return { checkedAt, stats: parseStats(parsed, day), unavailable: null, pricesUrl };
    } catch {
      return unavailable(UNREADABLE);
    }
  } catch {
    return unavailable("The app's usage numbers could not be reached.");
  }
}
