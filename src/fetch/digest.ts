import { handlingStatuses, requirementPattern, type DashboardConfig } from "../config.ts";
import type { BoardItem, Digest, ShippedPr } from "../types.ts";
import type { GitHub } from "./github.ts";

interface RestPr {
  number: number;
  title: string;
  html_url: string;
  merged_at: string | null;
  body: string | null;
  base: { ref: string };
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The PR's client note, word for word: the first non-empty paragraph under a heading named
 * `heading` (config.clientNote.heading, matched literally, any level, any case). Null if the PR has none yet.
 */
export function clientNote(body: string | null, heading: string): string | null {
  if (!body) return null;
  const m = body.match(new RegExp(`^#{1,6}\\s*${escapeRegExp(heading)}\\s*$([\\s\\S]*?)(?=^#{1,6}\\s|(?![\\s\\S]))`, "im"));
  const text = m?.[1]?.replace(/<!--[\s\S]*?-->/g, "").trim();
  return text ? text.split(/\n\s*\n/)[0]!.replace(/\s+/g, " ").trim() : null;
}

/** The requirement IDs `text` names, once each, in order. `pattern` is requirementPattern(config). */
export function requirementIds(text: string | null, pattern: RegExp): string[] {
  return [...new Set((text ?? "").match(pattern) ?? [])];
}

/**
 * The requirement IDs a board issue counts toward (#43). With config.requirements.issueLine: only those on
 * the body's first line starting with that label and a colon ("Implements: FR-3, NFR-3"); no such line means
 * none. Without it: every ID the title or body mentions.
 */
function issueRequirements(title: string, body: string | null, config: DashboardConfig): string[] {
  const pattern = requirementPattern(config);
  const { issueLine } = config.requirements;
  if (issueLine === undefined) return requirementIds(`${title}\n${body ?? ""}`, pattern);
  const line = (body ?? "").match(new RegExp(`^${escapeRegExp(issueLine)}:(.*)`, "m"));
  return requirementIds(line?.[1] ?? null, pattern);
}

/** Every PR merged into the app's branch (config.app.branch), newest first. */
export async function fetchMergedPrs(gh: GitHub, config: DashboardConfig): Promise<ShippedPr[]> {
  const { repo, branch } = config.app;
  const pattern = requirementPattern(config);
  const prs = await gh.restAll<RestPr>(`/repos/${repo}/pulls?state=closed&base=${encodeURIComponent(branch)}&sort=updated&direction=desc`);
  return prs
    .filter((p) => p.merged_at)
    .map((p) => ({
      number: p.number,
      title: p.title,
      url: p.html_url,
      mergedAt: p.merged_at!,
      clientNote: clientNote(p.body, config.clientNote.heading),
      requirements: requirementIds(`${p.title}\n${p.body ?? ""}`, pattern),
    }))
    .sort((a, b) => b.mergedAt.localeCompare(a.mergedAt));
}

const BOARD_QUERY = `
query($login: String!, $number: Int!, $after: String) {
  user(login: $login) {
    projectV2(number: $number) {
      url
      items(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          status: fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
          priority: fieldValueByName(name: "Priority") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
          kind: fieldValueByName(name: "Kind") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
          content {
            ... on Issue {
              number title url state body
              repository { nameWithOwner }
              labels(first: 20) { nodes { name } }
            }
          }
        }
      }
    }
  }
}`;

interface BoardNode {
  status: { name: string } | null;
  priority: { name: string } | null;
  kind: { name: string } | null;
  content: {
    number?: number;
    title?: string;
    url?: string;
    state?: string;
    body?: string | null;
    repository?: { nameWithOwner: string };
    labels?: { nodes: Array<{ name: string }> };
  } | null;
}

export interface OpenIssue extends BoardItem {
  requirements: string[];
}

/** Any issue on the board for this repo, open or closed, with its GitHub state ("OPEN", "CLOSED"). */
export interface BoardIssue extends OpenIssue {
  state: string;
}

/**
 * Issues on the config's project board (config.board) for the app repo, with their board fields:
 * `issues` holds every one (any state, for progress, #4), `open` only the open ones (for the digest).
 */
export async function fetchBoard(gh: GitHub, config: DashboardConfig): Promise<{ url: string; open: OpenIssue[]; issues: BoardIssue[] }> {
  const repo = config.app.repo;
  const { owner, number: projectNumber, fromClientLabel } = config.board;
  const issues: BoardIssue[] = [];
  let url = "";
  let after: string | null = null;
  do {
    const data: { user: { projectV2: { url: string; items: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: BoardNode[] } } } } =
      await gh.graphql(BOARD_QUERY, { login: owner, number: projectNumber, after });
    const proj = data.user.projectV2;
    url = proj.url;
    for (const n of proj.items.nodes) {
      const c = n.content;
      if (!c?.number || c.repository?.nameWithOwner !== repo) continue;
      issues.push({
        number: c.number,
        title: c.title!,
        url: c.url!,
        status: n.status?.name ?? null,
        priority: n.priority?.name ?? null,
        kind: n.kind?.name ?? null,
        fromClient: (c.labels?.nodes ?? []).some((l) => l.name === fromClientLabel),
        requirements: issueRequirements(c.title!, c.body ?? null, config),
        state: c.state ?? "",
      });
    }
    after = proj.items.pageInfo.hasNextPage ? proj.items.pageInfo.endCursor : null;
  } while (after);
  const open = issues.filter((i) => i.state === "OPEN").map(({ state: _s, ...item }): OpenIssue => item);
  return { url, open, issues };
}

/** Most urgent first (config.board.priorities); an unknown or missing priority sorts last, then by number. */
const byPriority = (priorities: string[]) => (a: BoardItem, b: BoardItem) =>
  (priorities.indexOf(a.priority ?? "") + 1 || 99) - (priorities.indexOf(b.priority ?? "") + 1 || 99) || a.number - b.number;

const strip = ({ requirements: _r, ...item }: OpenIssue): BoardItem => item;

export function buildDigest(merged: ShippedPr[], board: { url: string; open: OpenIssue[] }, now: Date, config: DashboardConfig): Digest {
  const { status, epicKind, priorities } = config.board;
  const dayAgo = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const weekAgo = new Date(now.getTime() - 7 * 24 * 3600_000).toISOString();
  const withStatus = (s: string) => board.open.filter((i) => i.status === s).sort(byPriority(priorities)).map(strip);
  return {
    windowStart: dayAgo,
    shippedToday: merged.filter((p) => p.mergedAt >= dayAgo),
    shippedThisWeek: merged.filter((p) => p.mergedAt >= weekAgo && p.mergedAt < dayAgo),
    needsYou: withStatus(status.needsYou),
    // In progress, then in review when the board has that column.
    inProgress: handlingStatuses(config).flatMap((s) => withStatus(s)),
    upNext: withStatus(status.upNext).filter((i) => i.kind !== epicKind).slice(0, 5),
    boardUrl: board.url,
  };
}
