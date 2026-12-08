/**
 * The wiki bundle contract (#74, D-9): what the app repo's Wiki workflow publishes on each merge and
 * the mirror job copies, byte for byte, into wiki-bundle.json. Coordinator-owned, like src/types.ts:
 * the mirror, the CI check and the page all read a bundle through parseWikiBundle.
 *
 * No dependencies, so the workflows can run it without an install.
 */
interface WikiEntry {
  slug: string;
  /** The page's file in the app repo, e.g. docs/wiki/game-survival.md. */
  path: string;
  title: string;
  status: "current" | "out-of-date";
  /** The line under the headline, computed by the app repo's code and printed word for word (P-1). */
  freshness: string;
  /** Who agreed the page and when. fingerprints' keys name its sources: requirement:ID, glossary:ID, file:path[#pointer], issue:n, pr:n, external:url. */
  affirmed: { by: string; at: string; commit: string; fingerprints: Record<string, string> };
  /** The page itself, without front matter. Printed word for word (P-1). */
  markdown: string;
}

/** A promise: what we agreed and whether it's kept. */
export interface WikiPage extends WikiEntry {
  /** Requirement IDs this page is the promise for. */
  promises: string[];
  state: "kept" | "at-risk" | "not-yet";
}

/** A guide, such as "How to play" (#78): it promises nothing, so it has no state. */
export interface WikiGuide extends WikiEntry {
  /** The id of one of the bundle's topics. */
  topic: string;
}

export interface WikiTopic {
  id: string;
  title: string;
}

export interface WikiBundle {
  schema_version: 1;
  /** The app repo commit the bundle was built at. */
  commit: string;
  /** The promises. */
  pages: WikiPage[];
  /** The headings guides are listed under, in reading order, even one with no guides. Absent, like guides, from a bundle made before #78. */
  topics?: WikiTopic[];
  /** In reading order: by topic, then within it. No slug is shared with a promise. */
  guides?: WikiGuide[];
}

const SHA = /^[0-9a-f]{40}$/;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const PATH = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.md$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

/**
 * A bundle's text, checked. Throws an Error saying in plain words what is wrong, so a bad bundle
 * never replaces a good one (P-2). A page nobody agreed to makes the whole bundle bad: only agreed
 * wording may be shown (P-1).
 */
export function parseWikiBundle(text: string): WikiBundle {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("the wiki bundle is not valid JSON");
  }
  if (!isObject(data)) throw new Error("the wiki bundle is not an object");
  if (data.schema_version !== 1) throw new Error("the wiki bundle's schema_version is not 1");
  if (typeof data.commit !== "string" || !SHA.test(data.commit)) throw new Error("the wiki bundle's commit is not a full commit sha");
  if (!Array.isArray(data.pages)) throw new Error("the wiki bundle has no list of pages");
  for (const list of ["topics", "guides"] as const) {
    if (data[list] !== undefined && !Array.isArray(data[list])) throw new Error(`the wiki bundle's ${list} are not a list`);
  }
  const topics = new Set<string>();
  ((data.topics ?? []) as unknown[]).forEach((t, i) => {
    if (!isObject(t) || !isText(t.id) || !isText(t.title)) throw new Error(`wiki topic ${i + 1} has no id or title`);
    if (topics.has(t.id)) throw new Error(`wiki topic "${t.id}" appears twice`);
    topics.add(t.id);
  });
  const slugs = new Set<string>();
  /** What promises and guides share. `own` checks the rest, returning what's wrong or null. */
  const check = (kind: "page" | "guide", own: (p: Record<string, unknown>) => string | null) => (p: unknown, i: number) => {
    const bad = (why: string): never => {
      throw new Error(`wiki ${kind} ${isObject(p) && typeof p.slug === "string" ? `"${p.slug}"` : i + 1} ${why}`);
    };
    if (!isObject(p)) return bad("is not an object");
    if (typeof p.slug !== "string" || !SLUG.test(p.slug)) return bad("has a bad slug");
    if (slugs.has(p.slug)) return bad("appears twice");
    slugs.add(p.slug);
    if (typeof p.path !== "string" || !PATH.test(p.path)) return bad("has a bad path");
    for (const f of ["title", "freshness", "markdown"] as const) if (!isText(p[f])) return bad(`has no ${f}`);
    const why = own(p);
    if (why !== null) return bad(why);
    const a = p.affirmed;
    if (!isObject(a) || !isText(a.by) || !isText(a.at) || !isText(a.commit) || !isObject(a.fingerprints)) return bad("has not been agreed");
    if (!["current", "out-of-date"].includes(p.status as string)) return bad("has an unknown status");
  };
  data.pages.forEach(check("page", (p) => {
    if (!Array.isArray(p.promises) || !p.promises.every(isText)) return "has a bad list of promises";
    return ["kept", "at-risk", "not-yet"].includes(p.state as string) ? null : "has an unknown state";
  }));
  ((data.guides ?? []) as unknown[]).forEach(check("guide", (p) => (topics.has(p.topic as string) ? null : "has an unknown topic")));
  return data as unknown as WikiBundle;
}

/** A wiki file's text after its front matter (the same rule as the app repo's packages/wiki), or null when it has none. */
export function wikiBody(file: string): string | null {
  const m = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(file);
  return m ? file.slice(m[0].length) : null;
}
