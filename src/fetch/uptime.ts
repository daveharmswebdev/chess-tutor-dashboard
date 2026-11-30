/**
 * The app's uptime over the last 7 days, or the days since monitoring began (config.uptime.since,
 * #66), from an external monitor (#2, D-1, O-3): UptimeRobot v3
 * GET /monitors/{id}/stats/uptime?from&to (MonitorUptimeStatsDto). Only the fields the contract
 * (src/types.ts UptimeStats) declares are copied, as sent (P-1); the ratio is never rounded here.
 * Any failure gives stats null and one plain sentence (P-2), never a made-up or zero figure. Exactly
 * one request, no retry: the free plan allows 10 a minute. Never throws. The key is only ever put in
 * the Authorization header: no message here mentions it, an error code or a response body (P-6, P-7).
 */
import type { DashboardConfig } from "../config.ts";
import type { Uptime, UptimeStats } from "../types.ts";
import { plannedAt } from "./demo.ts";

export interface UptimeInput {
  /** config.uptime; undefined when the module is on but the section is missing. */
  uptime: DashboardConfig["uptime"];
  /** The read-only API key (env UPTIME_API_KEY). */
  key: string | undefined;
  now: Date;
  /** The snapshot's date (YYYY-MM-DD in `timezone`): with config.uptime.since it sets days (#66). */
  date: string;
  /** config.dashboard.timezone: config.uptime.since is a date there. */
  timezone: string;
}

const API = "https://api.uptimerobot.com/v3";
const DAYS = 7;
const NOT_SET = "The uptime monitor is not set in the dashboard config.";

/** A YYYY-MM-DD calendar date as a UTC day number, or NaN when it is not one (e.g. 2026-11-31). */
function dayNumber(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return NaN;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(ms).toISOString().slice(0, 10) === date ? ms / DAY_MS : NaN;
}

/**
 * The window to ask for (#66): with no `since`, the last 7 days. With one, the calendar days from
 * since to the snapshot's date, counting both (1 on the day monitoring began), at most 7; from is the
 * later of now - 7 d and 00:00 on since in the dashboard timezone. null when since is not a date,
 * lies after the snapshot's date, or starts no earlier than now: a misconfiguration (days is then
 * still the count, or 7 when there is none to make).
 */
function uptimeWindow(since: string | undefined, date: string, timezone: string, now: Date): { days: number; from: Date | null } {
  const weekAgo = new Date(now.getTime() - DAYS * DAY_MS);
  if (since === undefined) return { days: DAYS, from: weekAgo };
  const counted = dayNumber(date) - dayNumber(since) + 1;
  if (!Number.isFinite(counted) || counted < 1) return { days: DAYS, from: null };
  const days = Math.min(DAYS, counted);
  // 00:00 on since in the dashboard timezone, DST-correct (planDemo's local-time-to-instant rule).
  const midnight = plannedAt(since, { DEMO_TIME: "00:00", DEMO_TZ: timezone });
  if (midnight === null) return { days, from: null };
  const from = new Date(Math.max(weekAgo.getTime(), Date.parse(midnight)));
  return { days, from: from.getTime() < now.getTime() ? from : null };
}
const DAY_MS = 86_400_000;
const TIMEOUT_MS = 30_000;
const TIMED_OUT = "The uptime monitor did not answer within 30 seconds.";
const UNREADABLE ="The uptime monitor's answer came back in a form the dashboard could not read.";

class Unreadable extends Error {}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const text = (v: unknown): string => {
  if (typeof v !== "string" || v === "") throw new Unreadable();
  return v;
};

/** Copies a MonitorUptimeStatsDto into UptimeStats, or throws Unreadable. Extra fields are ignored. */
function parseStats(v: unknown): UptimeStats {
  if (!isObject(v)) throw new Unreadable();
  const { uptime, total_downtime_seconds: downtime, incident_count: incidents } = v;
  if (!finite(uptime) || uptime < 0 || uptime > 100) throw new Unreadable();
  if (!finite(downtime) || downtime < 0) throw new Unreadable();
  if (!Number.isInteger(incidents) || (incidents as number) < 0) throw new Unreadable();
  const from = text(v.from);
  const to = text(v.to);
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Unreadable();
  // Sanity checks against the reported window, so an answer that differs from the spec shows the
  // unreadable reason rather than a wrong figure (P-2, P-7). The ratio is otherwise not cross-checked
  // with the downtime: the monitor may count only the time it was monitoring.
  const window = (end - start) / 1000;
  if (downtime > window + 60) throw new Unreadable();
  // A 0..1 fraction instead of a percentage: 1% or less is only plausible when the app was down for
  // nearly the whole window.
  if (uptime <= 1 && downtime < 0.98 * window) throw new Unreadable();
  return { ratio: uptime, downtimeSeconds: downtime, incidents: incidents as number, from, to };
}

function statusReason(status: number): string {
  if (status === 401) return "The uptime monitor did not accept the dashboard's key.";
  if (status === 403) return "The uptime monitor's key is not allowed to read the uptime figures.";
  if (status === 404) return "The uptime monitor could not find the app's monitor.";
  if (status === 429) return "The uptime monitor asked the dashboard to wait; the next update will try again.";
  return `The uptime monitor answered with an error (HTTP ${status}).`;
}

export async function fetchUptime(input: UptimeInput): Promise<Uptime> {
  const { uptime, key, now, date, timezone } = input;
  const checkedAt = now.toISOString();
  // No status page to link when the config section is missing; the contract's url is a plain string.
  const url = uptime?.statusPage ?? "";
  let days = DAYS;
  const unavailable = (reason: string): Uptime => ({ checkedAt, provider: "uptimerobot", days, stats: null, unavailable: reason, url });
  try {
    if (uptime === undefined) return unavailable(NOT_SET);
    const window = uptimeWindow(uptime.since, date, timezone, now);
    days = window.days;
    if (window.from === null) return unavailable(NOT_SET);
    if (!key || key.trim() === "") return unavailable("The dashboard's access to the uptime monitor is not set up.");

    const endpoint = new URL(`${API}/monitors/${encodeURIComponent(String(uptime.monitorId))}/stats/uptime`);
    endpoint.searchParams.set("from", window.from.toISOString());
    endpoint.searchParams.set("to", checkedAt);
    const timedOut = (err: unknown) => (err as { name?: unknown } | null)?.name === "TimeoutError";
    let res: Response;
    try {
      res = await fetch(endpoint, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
      return unavailable(timedOut(err) ? TIMED_OUT : "The uptime monitor could not be reached.");
    }
    if (!res.ok) return unavailable(statusReason(res.status));

    let parsed: unknown;
    try {
      parsed = await res.json();
    } catch (err) {
      // The same signal bounds the body: a stalled body is a timeout, not an unreadable answer.
      return unavailable(timedOut(err) ? TIMED_OUT : UNREADABLE);
    }
    try {
      return { checkedAt, provider: "uptimerobot", days, stats: parseStats(parsed), unavailable: null, url };
    } catch {
      return unavailable(UNREADABLE);
    }
  } catch {
    return unavailable("The uptime monitor could not be reached.");
  }
}
