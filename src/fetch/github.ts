import { execFileSync } from "node:child_process";

export type Env = Record<string, string | undefined>;

/** A GitHub API client. The token is read from `env` per request and only ever goes into the Authorization header (P-6). */
export interface GitHub {
  rest<T>(path: string): Promise<T>;
  /** Follows page=N until a short page comes back. */
  restAll<T>(path: string, max?: number): Promise<T[]>;
  graphql<T>(query: string, variables: Record<string, unknown>): Promise<T>;
}

/** GH_TOKEN in CI; locally falls back to the logged-in gh CLI. */
function token(env: Env): string {
  const t = env.GH_TOKEN ?? env.GITHUB_TOKEN;
  if (t) return t;
  try {
    return execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
  } catch {
    throw new Error("No GitHub token: set GH_TOKEN or log in with `gh auth login`.");
  }
}

const TIMEOUT_MS = 30_000;

/** The User-Agent GitHub asks for: the name part of the dashboard's own repo (config.dashboard.repo). */
export const userAgent = (dashboardRepo: string): string => dashboardRepo.split("/").pop()!;

export function gitHub(env: Env, userAgentName: string): GitHub {
  const headers = () => ({
    Authorization: `Bearer ${token(env)}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": userAgentName,
  });

  async function rest<T>(path: string): Promise<T> {
    const res = await fetch(`https://api.github.com${path}`, { headers: headers(), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`GitHub ${path}: ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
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
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json()) as { data?: T; errors?: unknown };
    if (!res.ok || body.errors) throw new Error(`GitHub GraphQL: ${res.status} ${JSON.stringify(body.errors)}`);
    return body.data as T;
  }

  return { rest, restAll, graphql };
}
