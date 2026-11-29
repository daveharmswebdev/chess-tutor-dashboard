import { execFileSync } from "node:child_process";

export type Env = Record<string, string | undefined>;

/** A GitHub API client. The token is read from `env` per request and only ever goes into the Authorization header (P-6). */
export interface GitHub {
  rest<T>(path: string): Promise<T>;
  /** Follows page=N until a short page comes back. */
  restAll<T>(path: string, max?: number): Promise<T[]>;
  graphql<T>(query: string, variables: Record<string, unknown>): Promise<T>;
}

/** Injectable clock and sleep, so tests never really wait (#60). */
export interface GitHubOptions {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Where to report each retry (one line each, never headers or the token). Default: silent. */
  warn?: (message: string) => void;
}

/**
 * A failure worth trying again; `waitMs` is GitHub's own ask (retry-after or rate-limit reset), if it gave one.
 * `short` is the same message with the body cut to BODY_CHARS, for the retry warning.
 */
class Transient extends Error {
  // Plain fields, not parameter properties: Node's type stripping refuses those.
  readonly waitMs?: number;
  readonly short: string;
  constructor(message: string, waitMs?: number, short: string = message) {
    super(message);
    this.waitMs = waitMs;
    this.short = short;
  }
}
/** A failure that will not clear by itself (no token, bad token, not found, bad query): thrown at once. */
class Permanent extends Error {}

/** GH_TOKEN in CI; locally falls back to the logged-in gh CLI. */
function token(env: Env): string {
  const t = env.GH_TOKEN ?? env.GITHUB_TOKEN;
  if (t) return t;
  try {
    return execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
  } catch {
    // Permanent: no retry can produce a token (#60).
    throw new Permanent("No GitHub token: set GH_TOKEN or log in with `gh auth login`.");
  }
}

const TIMEOUT_MS = 30_000;
/** One first try plus three retries for a transient failure (#60, O-1). */
const ATTEMPTS = 4;
/** Longest single wait: if GitHub asks for more, give up rather than hang the job (snapshot.yml allows 10 minutes). */
const MAX_WAIT_MS = 60_000;
/** Most waiting one call may do across its retries, so retries alone cannot reach the job timeout. */
const WAIT_BUDGET_MS = 90_000;
/** How much of a response body goes into a warning or a non-JSON error. */
const BODY_CHARS = 200;
/** Backoff without a hint from GitHub: 1 s, 2 s, 4 s, plus a little jitter. */
const BACKOFF_MS = 1_000;
const JITTER_MS = 250;

/** The User-Agent GitHub asks for: the name part of the dashboard's own repo (config.dashboard.repo). */
export const userAgent = (dashboardRepo: string): string => dashboardRepo.split("/").pop()!;


const TRANSIENT_STATUS = new Set([429, 500, 502, 503, 504]);

/** A 403 that is GitHub's primary or secondary rate limit rather than a missing permission. */
const rateLimited403 = (res: Response): boolean =>
  res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after"));

const transientStatus = (res: Response): boolean => TRANSIENT_STATUS.has(res.status) || rateLimited403(res);

export function gitHub(env: Env, userAgentName: string, options: GitHubOptions = {}): GitHub {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const warn = options.warn ?? (() => {});

  const headers = () => ({
    Authorization: `Bearer ${token(env)}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": userAgentName,
  });

  /** What GitHub asked us to wait: retry-after (seconds), else the rate-limit reset (epoch seconds) when the limit is spent. */
  function askedWait(res: Response): number | undefined {
    const after = res.headers.get("retry-after");
    if (after !== null && /^\d+$/.test(after.trim())) return Number(after) * 1000;
    const reset = res.headers.get("x-ratelimit-reset");
    if (reset !== null && /^\d+$/.test(reset.trim()) && res.headers.get("x-ratelimit-remaining") === "0")
      return Math.max(0, Number(reset) * 1000 - now());
    return undefined;
  }

  /** Runs `attempt` up to ATTEMPTS times; a network error or timeout counts as transient, like a 5xx. */
  async function withRetry<T>(label: string, attempt: () => Promise<T>): Promise<T> {
    let waited = 0;
    for (let n = 1; ; n++) {
      let failure: Transient;
      try {
        return await attempt();
      } catch (err) {
        if (err instanceof Permanent) throw new Error(err.message);
        failure = err instanceof Transient ? err : new Transient(`${label}: ${err instanceof Error ? err.message : String(err)}`);
      }
      const tries = `${n} ${n === 1 ? "attempt" : "attempts"}`;
      if (n >= ATTEMPTS) throw new Error(`${failure.message} (gave up after ${tries})`);
      const wait = failure.waitMs ?? BACKOFF_MS * 2 ** (n - 1) + Math.floor(Math.random() * JITTER_MS);
      if (wait > MAX_WAIT_MS) throw new Error(`${failure.message} (GitHub asked to wait ${Math.ceil(wait / 1000)} s; gave up after ${tries})`);
      if (waited + wait > WAIT_BUDGET_MS) throw new Error(`${failure.message} (wait budget of ${WAIT_BUDGET_MS / 1000} s ran out; gave up after ${tries})`);
      warn(`Warning: ${failure.short}; retry ${n} of ${ATTEMPTS - 1} in ${(wait / 1000).toFixed(1)} s`);
      waited += wait;
      await sleep(wait);
    }
  }

  async function rest<T>(path: string): Promise<T> {
    const label = `GitHub ${path}`;
    return withRetry(label, async () => {
      const res = await fetch(`https://api.github.com${path}`, { headers: headers(), signal: AbortSignal.timeout(TIMEOUT_MS) });
      const text = await res.text();
      if (!res.ok) {
        const message = `${label}: ${res.status} ${text}`;
        if (transientStatus(res)) throw new Transient(message, askedWait(res), `${label}: ${res.status} ${text.slice(0, BODY_CHARS)}`);
        throw new Permanent(message);
      }
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new Permanent(`${label}: ${res.status} non-JSON body: ${text.slice(0, BODY_CHARS)}`);
      }
    });
  }

  async function restAll<T>(path: string, max = 1000): Promise<T[]> {
    const out: T[] = [];
    const sep = path.includes("?") ? "&" : "?";
    for (let page = 1; out.length < max; page++) {
      const batch = await rest<T[]>(`${path}${sep}per_page=100&page=${page}`);
      out.push(...batch);
      if (batch.length < 100) break;
    }
    return out;
  }

  async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const label = "GitHub GraphQL";
    return withRetry(label, async () => {
      const res = await fetch("https://api.github.com/graphql", {
        method: "POST",
        headers: { ...headers(), "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const text = await res.text();
      let body: { data?: T; errors?: unknown };
      try {
        body = JSON.parse(text) as { data?: T; errors?: unknown };
      } catch {
        // A 502 often comes back as an HTML page: not JSON, but still transient.
        const message = `${label}: ${res.status} non-JSON body: ${text.slice(0, BODY_CHARS)}`;
        if (transientStatus(res)) throw new Transient(message, askedWait(res));
        throw new Permanent(message);
      }
      if (!res.ok || body.errors) {
        const errors = JSON.stringify(body.errors);
        const message = `${label}: ${res.status} ${errors}`;
        const rateLimited = Array.isArray(body.errors) && body.errors.some((e) => (e as { type?: unknown } | null)?.type === "RATE_LIMITED");
        if (transientStatus(res) || rateLimited) throw new Transient(message, askedWait(res), `${label}: ${res.status} ${String(errors).slice(0, BODY_CHARS)}`);
        throw new Permanent(message);
      }
      return body.data as T;
    });
  }

  return { rest, restAll, graphql };
}
