/**
 * The wiki (#74, #78, D-9): a bundle's promises and guides as HTML. Page text and freshness are printed word for word
 * (P-1); everything from the bundle is escaped, and Markdown may produce only the HTML written here.
 *
 * The dashboard footer's claim about AI must never appear here: wiki pages are drafted by a model
 * and agreed by the owner.
 */
import { posix } from "node:path";
import { Marked, Renderer, type Token } from "marked";
import type { DashboardConfig } from "./config.ts";
import { cfg, esc, FONT_LINKS } from "./page.ts";
import type { WikiBundle, WikiGuide, WikiPage } from "./wiki-bundle.ts";

type Page = WikiPage | WikiGuide;
const allPages = (bundle: WikiBundle): Page[] => [...bundle.pages, ...(bundle.guides ?? [])];

const REL = `rel="noopener noreferrer"`;
const out = (href: string, label: string) => `<a href="${esc(href)}" ${REL}>${esc(label)}</a>`;

const repoUrl = (config: DashboardConfig) => `https://github.com/${config.app.repo}`;
const blobUrl = (config: DashboardConfig, bundle: WikiBundle) => `${repoUrl(config)}/blob/${bundle.commit}`;

// ---------- Markdown ----------

/** Markdown text: an entity the author wrote stays as it is. */
const escText = (s: string) => s.replace(/&(?!#?\w+;)|[<>"']/g, (c) => esc(c));

/** The only raw HTML that stays HTML, exactly as spelled here. */
const FOLD_TAGS = /(<details>|<details open>|<summary>|<\/details>|<\/summary>)/;
/** split() with a capture group puts the matched tags at the odd indexes. */
const rawHtml = (raw: string) => raw.split(FOLD_TAGS).map((part, i) => (i % 2 ? part : escText(part))).join("");

const SECTION_MARKER = /^<!--\s*section:\s*([a-z0-9-]+)\s*-->$/;

/** Control characters, backslashes and entities can disguise an address, so none may be in one. */
const DISGUISED = /[\p{Cc}\\]|&#?\w+;/u;
const isHttp = (url: string) => /^https?:\/\//i.test(url) && !DISGUISED.test(url);

/** Each path segment encoded; null when a segment can't be (a lone surrogate). */
const encodePath = (path: string): string | null => {
  try {
    return path.split("/").map(encodeURIComponent).join("/");
  } catch {
    return null;
  }
};

/** Where a link in `page` goes, or null when it is refused. A relative link is resolved in the app repo; `quoted` when the text is shown on another page. */
function resolveLink(raw: string, page: Page, bundle: WikiBundle, config: DashboardConfig, quoted: boolean): string | null {
  const href = raw.replaceAll("&amp;", "&").trim();
  if (href === "" || DISGUISED.test(href)) return null;
  if (isHttp(href)) return href;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) return null;
  if (href.startsWith("#") && !quoted) return href;

  const [, rawPath = "", query = "", fragment = ""] = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(href) ?? [];
  let path: string;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (DISGUISED.test(path)) return null;
  const target = path === ""
    ? page.path
    : posix.normalize(path.startsWith("/") ? path.replace(/^\/+/, "") : posix.join(posix.dirname(page.path), path));
  // Outside the repo, or its root.
  if (/^\.\.?(?:\/|$)/.test(target)) return null;
  const wikiPage = allPages(bundle).find((p) => p.path === target);
  if (wikiPage) return `/wiki/${wikiPage.slug}${fragment}`;
  const encoded = encodePath(target);
  return encoded === null ? null : `${blobUrl(config, bundle)}/${encoded}${query}${fragment}`;
}

function markdownFor(page: Page, bundle: WikiBundle, config: DashboardConfig, quoted = false): Marked {
  return new Marked({
    renderer: {
      html: (token) => rawHtml(token.raw),
      text(token) {
        return "tokens" in token && token.tokens ? this.parser.parseInline(token.tokens) : escText(token.text);
      },
      code: ({ text }) => `<pre tabindex="0"><code>${esc(text)}\n</code></pre>\n`,
      codespan: ({ text }) => `<code>${esc(text)}</code>`,
      image: ({ text, href }) => escText(`[image: ${text} (${href})]`),
      link({ href, title, tokens }) {
        const label = this.parser.parseInline(tokens);
        const url = resolveLink(href, page, bundle, config, quoted);
        if (url === null) return `${label} (${esc(href)})`;
        return `<a href="${esc(url)}"${title ? ` title="${esc(title)}"` : ""} ${REL}>${label}</a>`;
      },
      table(token) {
        // tabindex: a keyboard must be able to scroll a wide table.
        return `<div class="scroll" tabindex="0">${Renderer.prototype.table.call(this, token)}</div>\n`;
      },
    },
  });
}

const STATE_WORDS: Record<WikiPage["state"], string> = { kept: "kept", "at-risk": "at risk", "not-yet": "not yet" };
/** Whether the promise is kept, on the list and on its page, whatever the headline says (D-9, P-7). */
const state = (p: WikiPage) => `<span class="state state-${esc(p.state)}">${esc(STATE_WORDS[p.state])}</span>`;

/** The freshness line, word for word, marked when the page is out of date (P-7). */
const freshness = (p: Page) => `<p class="freshness${p.status === "out-of-date" ? " out-of-date" : ""}">${esc(p.freshness)}</p>`;

/** The page's Markdown without section markers, split at its headline (null when it doesn't start with one). */
function splitHeadline(page: Page, marked: Marked): { head: Token | null; rest: Token[] } {
  const tokens: Token[] = marked.lexer(page.markdown).filter((t) => !(t.type === "html" && SECTION_MARKER.test(t.raw.trim())));
  const first = tokens.findIndex((t) => t.type !== "space");
  const head = tokens[first];
  return head?.type === "heading" && head.depth === 1 ? { head, rest: tokens.slice(first + 1) } : { head: null, rest: tokens };
}

/** The page's Markdown as HTML, with the freshness line directly under its headline, then a promise's state. */
function pageBody(page: Page, bundle: WikiBundle, config: DashboardConfig): string {
  const marked = markdownFor(page, bundle, config);
  const { head, rest } = splitHeadline(page, marked);
  const promise = bundle.pages.find((p) => p === page);
  return `${head ? marked.parser([head]) : `<h1>${esc(page.title)}</h1>\n`}${freshness(page)}\n${promise ? `${state(promise)}\n` : ""}${marked.parser(rest)}`;
}

/** A guide's text between its headline and its next heading, as HTML for the home page; null when there is none. */
function guideOpening(guide: WikiGuide, bundle: WikiBundle, config: DashboardConfig): string | null {
  const marked = markdownFor(guide, bundle, config, true);
  const { head, rest } = splitHeadline(guide, marked);
  if (!head) return null;
  const next = rest.findIndex((t) => t.type === "heading");
  const html = marked.parser(next === -1 ? rest : rest.slice(0, next));
  return html.replace(/<[^>]*>/g, "").trim() === "" ? null : html;
}

// ---------- Sources ----------

/** One source of a page, linked (P-4); an unknown kind or unsafe value prints as plain text. */
function source(key: string, bundle: WikiBundle, config: DashboardConfig): string {
  const [, kind, value = ""] = /^([a-z]+):(.+)$/s.exec(key) ?? [];
  const repo = repoUrl(config);
  const blob = blobUrl(config, bundle);
  const isId = /^[\w.-]+$/.test(value);
  const isNumber = /^[1-9]\d*$/.test(value);
  if (kind === "requirement" && isId) return out(`${blob}/docs/requirements.md`, value);
  if (kind === "glossary" && isId) return out(`${blob}/docs/glossary.json`, `the glossary wording of ${value}`);
  if (kind === "issue" && isNumber) return out(`${repo}/issues/${value}`, `issue #${value}`);
  if (kind === "pr" && isNumber) return out(`${repo}/pull/${value}`, `PR #${value}`);
  if (kind === "external" && isHttp(value)) return out(value, value);
  if (kind === "file") {
    const hash = value.indexOf("#");
    const path = hash === -1 ? value : value.slice(0, hash);
    const pointer = hash === -1 ? "" : value.slice(hash + 1);
    const encoded = encodePath(path);
    const safe = encoded !== null && !/[\p{Cc}\\]/u.test(path) && path.split("/").every((s) => s !== "" && s !== "." && s !== "..");
    if (safe) return out(`${blob}/${encoded}`, pointer ? `${pointer} in ${path}` : path);
  }
  return esc(key);
}

function sourceList(page: Page, bundle: WikiBundle, config: DashboardConfig): string {
  const keys = Object.keys(page.affirmed.fingerprints);
  if (keys.length === 0) return "";
  return `<section class="sources">
<h2>Sources</h2>
<ul>${keys.map((k) => `<li>${source(k, bundle, config)}</li>`).join("\n")}</ul>
</section>`;
}

// ---------- Pages ----------

const wikiLink = (p: Page) => `<a href="/wiki/${esc(p.slug)}">${esc(p.title)}</a>`;

/** Each topic that has guides, with them in the bundle's order. */
const topicsWithGuides = (bundle: WikiBundle) =>
  (bundle.topics ?? [])
    .map(({ id, title }) => ({ title, guides: (bundle.guides ?? []).filter((g) => g.topic === id) }))
    .filter(({ guides }) => guides.length > 0);

/** Every page, the one at `current` marked. Rendered twice (no JavaScript): beside the content, and in a fold above it when there is no room; CSS shows one. */
function sidebar(bundle: WikiBundle, current: string | undefined): string {
  const item = (href: string, title: string) => `<li><a href="${esc(href)}"${href === current ? ` aria-current="page"` : ""}>${esc(title)}</a></li>`;
  const group = (title: string, pages: Page[]) =>
    `<li><span class="side-topic">${esc(title)}</span>\n<ul>\n${pages.map((p) => item(`/wiki/${p.slug}`, p.title)).join("\n")}\n</ul></li>`;
  const list = `<ul class="side-list">
${[
    item("/wiki", "Home"),
    ...topicsWithGuides(bundle).map((t) => group(t.title, t.guides)),
    ...(bundle.pages.length ? [group("Our promises", bundle.pages)] : []),
  ].join("\n")}
</ul>`;
  return `<nav class="wiki-side" aria-label="All pages">
${list}
</nav>
<details class="wiki-menu">
<summary>All pages</summary>
${list}
</details>`;
}

interface Shell {
  title?: string;
  main: string;
  config: DashboardConfig;
  /** Absent when there is no bundle to list in the sidebar and name in the footer. */
  bundle?: WikiBundle;
  /** Set on a promise or guide page. */
  page?: Page;
  /** The address to mark in the sidebar. Absent on the 404 page. */
  current?: string;
}

function shell({ title, main, config, bundle, page, current }: Shell): string {
  const provenance = bundle ? out(`${repoUrl(config)}/tree/${bundle.commit}`, `Copied from ${config.app.repo} at ${bundle.commit.slice(0, 7)}`) : "";
  // Fixed text with an apostrophe, left raw like the page's other fixed copy.
  const file = bundle && page ? `<a href="${esc(`${blobUrl(config, bundle)}/${page.path}`)}" ${REL}>This page's file</a>` : "";
  const content = bundle
    ? `<div class="container wiki-layout">
${sidebar(bundle, current)}
<main>
${main}
</main>
</div>`
    : `<main class="container">
${main}
</main>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title ? `${esc(title)} · ` : ""}${cfg(config.project.name)} · The wiki</title>
<meta name="theme-color" content="#161228">
${FONT_LINKS}
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/wiki.css">
</head>
<body${bundle ? ` class="has-side"` : ""}>
<header class="wiki-bar">
  <div class="container wiki-bar-inner">
    <span class="mono-label wiki-name">The wiki</span>
    <nav><a href="/">The dashboard</a></nav>
  </div>
</header>
${content}
<footer class="wiki-foot">
  <div class="container wiki-foot-inner">
    <img src="/logo.svg" alt="FortyAU" width="88" height="21">
    ${provenance}
    ${file}
  </div>
</footer>
<div class="grain" aria-hidden="true"></div>
</body>
</html>`;
}

const LEDE = `<p class="wiki-lede">What we agreed and whether it's kept, one page per promise.</p>`;

/** The home page as a list of promises alone: a bundle with no guides, or no bundle to show. */
const listPage = (body: string) => `<div class="wiki-hero">
<h1>What we <em>agreed</em>.</h1>
${LEDE}
</div>
${body}`;

/** Every promise, in bundle order. */
function promiseRows(bundle: WikiBundle): string {
  const row = (p: WikiPage) => `<li class="promise">
<h2>${wikiLink(p)}</h2>
${state(p)}
${freshness(p)}
</li>`;
  return bundle.pages.length ? `<ul class="promises">${bundle.pages.map(row).join("\n")}</ul>` : `<p class="notice">No promises agreed yet.</p>`;
}

/** /wiki: what the app is, the guides by topic, then the promises. */
export function renderWikiHome(bundle: WikiBundle, config: DashboardConfig): string {
  const first = bundle.guides?.[0];
  const home = (main: string) => shell({ config, bundle, current: "/wiki", main });
  if (!first) return home(listPage(promiseRows(bundle)));

  const opening = guideOpening(first, bundle, config);
  // The wrapper's end tag also closes a fold the opening left open, so it can't hide what follows (P-7).
  const intro = opening === null ? "" : `<div class="page intro">
${opening}</div>
${freshness(first)}
<p class="intro-more">${wikiLink(first)}</p>
`;
  const guideRow = (g: WikiGuide) => `<li>${wikiLink(g)}${g.status === "out-of-date" ? `\n${freshness(g)}` : ""}</li>`;
  const topics = topicsWithGuides(bundle).map(({ title, guides }) => `<section class="home-section">
<h2>${esc(title)}</h2>
<ul class="guides">
${guides.map(guideRow).join("\n")}
</ul>
</section>`);
  return home(`<div class="wiki-hero">
<h1>${cfg(config.project.name)}</h1>
${intro}</div>
${topics.join("\n")}
<section class="home-section" id="promises">
<h2>Our promises</h2>
${LEDE}
${promiseRows(bundle)}
</section>`);
}

/** /wiki with no bundle to show: not copied yet, or not readable (P-2). */
export const renderWikiUnavailable = (why: "absent" | "bad", config: DashboardConfig): string =>
  shell({ config, main: listPage(`<p class="notice${why === "bad" ? " notice-bad" : ""}">${why === "absent" ? "The wiki hasn't been copied yet." : "The wiki could not be opened."}</p>`) });

/** /wiki/:slug: one promise or guide, or null when the bundle has no such page. */
export function renderWikiPage(slug: string, bundle: WikiBundle, config: DashboardConfig): string | null {
  const page = allPages(bundle).find((p) => p.slug === slug);
  if (!page) return null;
  return shell({
    title: page.title,
    config,
    bundle,
    page,
    current: `/wiki/${page.slug}`,
    main: `<article class="page">
${pageBody(page, bundle, config)}</article>
${sourceList(page, bundle, config)}`,
  });
}

export const renderWikiNotFound = (bundle: WikiBundle, config: DashboardConfig): string =>
  shell({ config, bundle, main: `<div class="wiki-hero">\n<h1>There is no such page.</h1>\n<p class="wiki-lede"><a href="/wiki">Home</a></p>\n</div>` });

/** Requirement ID to the slugs of the pages that are its promise, for the dashboard's progress rows (D-3). */
export function promiseLinks(bundle: WikiBundle): Map<string, string[]> {
  const links = new Map<string, string[]>();
  for (const p of bundle.pages) for (const id of new Set(p.promises)) links.set(id, [...(links.get(id) ?? []), p.slug]);
  return links;
}
