/**
 * The app's uptime over the last 7 days from an external monitor (#2, D-1, O-3): UptimeRobot v3
 * GET /monitors/{id}/stats/uptime?from&to (MonitorUptimeStatsDto). Only the fields the contract
 * (src/types.ts UptimeStats) declares are copied, as sent (P-1); the ratio is never rounded here.
 * Any failure gives stats null and one plain sentence (P-2), never a made-up or zero figure. Exactly
 * one request, no retry: the free plan allows 10 a minute. Never throws. The key is only ever put in
 * the Authorization header: no message here mentions it, an error code or a response body (P-6, P-7).
 */
import type { DashboardConfig } from "../config.ts";
import type { Uptime, UptimeStats } from "../types.ts";

export interface UptimeInput {
  /** config.uptime; undefined when the module is on but the section is missing. */
  uptime: DashboardConfig["uptime"];
  /** The read-only API key (env UPTIME_API_KEY). */
  key: string | undefined;
  now: Date;
}

const API = "https://api.uptimerobot.com/v3";
const DAYS = 7;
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
  const { uptime, key, now } = input;
  const checkedAt = now.toISOString();
  // No status page to link when the config section is missing; the contract's url is a plain string.
  const url = uptime?.statusPage ?? "";
  const unavailable = (reason: string): Uptime => ({ checkedAt, provider: "uptimerobot", days: DAYS, stats: null, unavailable: reason, url });
  try {
    if (uptime === undefined) return unavailable("The uptime monitor is not set in the dashboard config.");
    if (!key || key.trim() === "") return unavailable("The dashboard's access to the uptime monitor is not set up.");

    const endpoint = new URL(`${API}/monitors/${encodeURIComponent(String(uptime.monitorId))}/stats/uptime`);
    endpoint.searchParams.set("from", new Date(now.getTime() - DAYS * DAY_MS).toISOString());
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
      return { checkedAt, provider: "uptimerobot", days: DAYS, stats: parseStats(parsed), unavailable: null, url };
    } catch {
      return unavailable(UNREADABLE);
    }
  } catch {
    return unavailable("The uptime monitor could not be reached.");
  }
}
