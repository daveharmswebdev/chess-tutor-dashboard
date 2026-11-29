/**
 * The slot clock (#33, O-1, D-1): the dashboard server starts the Snapshot and Demo workflows on
 * time, because GitHub's own schedule can run late. Each workflow's plan job decides whether
 * anything is due, so a dispatch at any time is safe.
 *
 * The target repo, the dispatched branch and the time zone come from the dashboard config (#48, K-1).
 * The token is only ever sent in the Authorization header; it never goes into a log line (P-6).
 */
import { loadConfig, type DashboardConfig } from "./config.ts";

export const WORKFLOWS = ["snapshot.yml", "demo.yml"] as const;
export const DEFAULT_TIMES = "07:00 16:00 17:00";
/** Minutes after each slot time that the dispatch fires. */
const OFFSET_MS = 2 * 60_000;
const CATCH_UP_MS = 60_000;
const TIMEOUT_MS = 30_000;

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

type Log = (line: string) => void;

/** Parses "HH:MM HH:MM ..." into [hour, minute] pairs; throws with a plain reason. */
export function parseTimes(times: string[]): [number, number][] {
  if (times.length === 0) throw new Error("no times given");
  return times.map((t) => {
    const m = TIME.exec(t);
    if (!m) throw new Error(`"${t}" is not a time in HH:MM (24-hour) form`);
    return [Number(m[1]), Number(m[2])];
  });
}

/** Throws a RangeError for an unknown zone. */
function partsIn(timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  return (d: Date) => {
    const p: Record<string, number> = {};
    for (const { type, value } of fmt.formatToParts(d)) if (type !== "literal") p[type] = Number(value);
    return p as { year: number; month: number; day: number; hour: number; minute: number; second: number };
  };
}

/**
 * The first instant at which the wall clock in `timeZone` reads y-m-d h:mi, or null when that
 * time does not exist that day (the spring-forward gap).
 */
function wallToInstant(parts: ReturnType<typeof partsIn>, y: number, mo: number, d: number, h: number, mi: number): number | null {
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  const offsetAt = (t: number) => {
    const p = parts(new Date(t));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
  };
  // The offsets in force a day either side cover both readings of an ambiguous or shifted time.
  const candidates = [...new Set([offsetAt(asUtc - 86_400_000), offsetAt(asUtc), offsetAt(asUtc + 86_400_000)])]
    .map((off) => asUtc - off)
    .filter((t) => {
      const p = parts(new Date(t));
      return p.year === y && p.month === mo && p.day === d && p.hour === h && p.minute === mi;
    })
    .sort((a, b) => a - b);
  return candidates[0] ?? null;
}

/**
 * The next instant strictly after `now` that is one of `times` (HH:MM) in `timeZone`, plus two
 * minutes. A time that does not exist that day is skipped; a time that happens twice counts once,
 * at the first. Throws on a malformed time, no times, or an unknown zone.
 */
export function nextFireAt(now: Date, times: string[], timeZone: string): Date {
  const hm = parseTimes(times);
  const parts = partsIn(timeZone);
  const today = parts(now);
  let best: number | null = null;
  for (let k = 0; k <= 3; k++) {
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day + k));
    for (const [h, mi] of hm) {
      const at = wallToInstant(parts, day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), h, mi);
      if (at === null) continue;
      const fire = at + OFFSET_MS;
      if (fire > now.getTime() && (best === null || fire < best)) best = fire;
    }
    if (best !== null) return new Date(best);
  }
  throw new Error("no slot time found in the next days");
}

/** What may be logged about a network error: its name and code, never its message (P-6). */
function errorFacts(err: unknown): string {
  if (!(err instanceof Error) && !(err instanceof DOMException)) return typeof err;
  const facts = [err.name];
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string") facts.push(code);
  const cause = (err as { cause?: unknown }).cause;
  if (cause instanceof Error) {
    const c = (cause as { code?: unknown }).code;
    facts.push(typeof c === "string" ? c : cause.name);
  }
  return facts.join(", ");
}

const safeLog = (log: Log, line: string) => {
  try {
    log(line);
  } catch {
    // A broken logger must not stop the dispatch.
  }
};

/** Starts each workflow with slot=true. One failure never stops the other; never throws. */
export async function dispatchSlot({ token, repo, ref, fetch, log }: { token: string; repo: string; ref: string; fetch: typeof globalThis.fetch; log: Log }): Promise<void> {
  for (const workflow of WORKFLOWS) {
    let line: string;
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ref, inputs: { slot: "true" } }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await res.body?.cancel().catch(() => {});
      line = res.status === 204 ? `Slot dispatch ${workflow}: ok` : `Slot dispatch ${workflow}: failed, HTTP ${res.status}`;
    } catch (err) {
      line = `Slot dispatch ${workflow}: failed, network error (${errorFacts(err)})`;
    }
    safeLog(log, line);
  }
}

export interface SlotClock {
  running: boolean;
  stop(): void;
}

interface ClockOptions {
  env: Record<string, string | undefined>;
  /** The dashboard config (#48, K-1). Absent: the repo's own dashboard.config.json. */
  config?: DashboardConfig;
  log: Log;
  fetch?: typeof globalThis.fetch;
  setTimeout?: typeof globalThis.setTimeout;
  clearTimeout?: typeof globalThis.clearTimeout;
  now?: () => Date;
}

/**
 * Reads the token and times from `env` and the repo, branch and time zone from the config; when a
 * setting is missing or wrong it logs why once and stays off.
 * Otherwise dispatches 60 s after start (catch-up), then at every slot. Timers are unref'd.
 */
export function startSlotClock({
  env, config = loadConfig(), log, fetch = globalThis.fetch, setTimeout = globalThis.setTimeout, clearTimeout = globalThis.clearTimeout, now = () => new Date(),
}: ClockOptions): SlotClock {
  const off = (reason: string): SlotClock => {
    safeLog(log, `Slot dispatch off: ${reason}`);
    return { running: false, stop() {} };
  };
  const token = env.GH_DISPATCH_TOKEN;
  if (!token) return off("GH_DISPATCH_TOKEN is not set; GitHub's own schedule still runs.");
  const { repo, branch: ref, timezone: timeZone } = config.dashboard;
  if (!REPO.test(repo)) return off(`dashboard.repo "${repo}" is not in owner/name form.`);
  const times = (env.DISPATCH_TIMES || DEFAULT_TIMES).split(/[\s,]+/).filter(Boolean);
  try {
    parseTimes(times);
  } catch (err) {
    return off(`DISPATCH_TIMES is not usable: ${(err as Error).message}.`);
  }
  try {
    partsIn(timeZone);
  } catch {
    return off(`dashboard.timezone "${timeZone}" is not a known time zone.`);
  }

  let handle: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const arm = (fn: () => void, ms: number) => {
    handle = setTimeout(fn, Math.max(0, ms));
    (handle as { unref?: () => unknown }).unref?.();
  };
  const fire = (due: number | null) => {
    if (stopped) return;
    // A timer can fire a moment early: schedule from the slot it was set for, not from before it.
    const from = Math.max(now().getTime(), due ?? 0);
    const next = nextFireAt(new Date(from), times, timeZone);
    arm(() => fire(next.getTime()), next.getTime() - now().getTime());
    safeLog(log, `Slot dispatch: next at ${next.toISOString()}`);
    void dispatchSlot({ token, repo, ref, fetch, log });
  };
  arm(() => fire(null), CATCH_UP_MS);
  safeLog(log, `Slot dispatch on: ${WORKFLOWS.join(" and ")} in ${repo} at ${times.join(" ")} ${timeZone} (+2 min), first in 60 s.`);
  return {
    running: true,
    stop() {
      stopped = true;
      if (handle !== undefined) clearTimeout(handle);
    },
  };
}
