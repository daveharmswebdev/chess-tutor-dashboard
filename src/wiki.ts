/**
 * The wiki (#74, D-9): a bundle's pages as HTML. Page text and freshness are printed word for word
 * (P-1); everything from the bundle is escaped, and Markdown may produce only the HTML written here.
 *
 * The dashboard footer's claim about AI must never appear here: wiki pages are drafted by a model
 * and agreed by the owner.
 */
import { posix } from "node:path";
import { Marked, Renderer, type Token } from "marked";
import type { DashboardConfig } from "./config.ts";
import { cfg, esc, FONT_LINKS } from "./page.ts";
import type { WikiBundle, WikiPage } from "./wiki-bundle.ts";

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

/** Where a link in `page` goes, or null when it is refused. A relative link is resolved in the app repo. */
function resolveLink(raw: string, page: WikiPage, bundle: WikiBundle, config: DashboardConfig): string | null {
  const href = raw.replaceAll("&amp;", "&").trim();
  if (href === "" || DISGUISED.test(href)) return null;
  if (isHttp(href)) return href;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) return null;
  if (href.startsWith("#")) return href;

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
  const wikiPage = bundle.pages.find((p) => p.path === target);
  if (wikiPage) return `/wiki/${wikiPage.slug}${fragment}`;
  const encoded = encodePath(target);
  return encoded === null ? null : `${blobUrl(config, bundle)}/${encoded}${query}${fragment}`;
}

function markdownFor(page: WikiPage, bundle: WikiBundle, config: DashboardConfig): Marked {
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
        const url = resolveLink(href, page, bundle, config);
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
const freshness = (p: WikiPage) => `<p class="freshness${p.status === "out-of-date" ? " out-of-date" : ""}">${esc(p.freshness)}</p>`;

/** The page's Markdown as HTML, with the freshness line directly under its headline. */
function pageBody(page: WikiPage, bundle: WikiBundle, config: DashboardConfig): string {
  const marked = markdownFor(page, bundle, config);
  const tokens: Token[] = marked.lexer(page.markdown).filter((t) => !(t.type === "html" && SECTION_MARKER.test(t.raw.trim())));
  const first = tokens.findIndex((t) => t.type !== "space");
  const head = tokens[first];
  if (head?.type === "heading" && head.depth === 1) {
    return `${marked.parser([head])}${freshness(page)}\n${state(page)}\n${marked.parser(tokens.slice(first + 1))}`;
  }
  return `<h1>${esc(page.title)}</h1>\n${freshness(page)}\n${state(page)}\n${marked.parser(tokens)}`;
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

function sourceList(page: WikiPage, bundle: WikiBundle, config: DashboardConfig): string {
  const keys = Object.keys(page.affirmed.fingerprints);
  if (keys.length === 0) return "";
  return `<section class="sources">
<h2>Sources</h2>
<ul>${keys.map((k) => `<li>${source(k, bundle, config)}</li>`).join("\n")}</ul>
</section>`;
}

// ---------- Pages ----------

const ALL_PROMISES = `<a href="/wiki">All promises</a>`;

interface Shell {
  title?: string;
  main: string;
  config: DashboardConfig;
  /** Absent when there is no bundle to name in the footer. */
  bundle?: WikiBundle;
  /** Set on a promise page. */
  page?: WikiPage;
  backToList?: boolean;
}

function shell({ title, main, config, bundle, page, backToList }: Shell): string {
  const provenance = bundle ? out(`${repoUrl(config)}/tree/${bundle.commit}`, `Copied from ${config.app.repo} at ${bundle.commit.slice(0, 7)}`) : "";
  // Fixed text with an apostrophe, left raw like the page's other fixed copy.
  const file = bundle && page ? `<a href="${esc(`${blobUrl(config, bundle)}/${page.path}`)}" ${REL}>This page's file</a>` : "";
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
<body>
<header class="wiki-bar">
  <div class="container wiki-bar-inner">
    <span class="mono-label wiki-name">The wiki</span>
    <nav>${backToList ? ALL_PROMISES : ""}<a href="/">The dashboard</a></nav>
  </div>
</header>
<main class="container">
${main}
</main>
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

const listPage = (config: DashboardConfig, body: string, bundle?: WikiBundle) =>
  shell({
    config,
    ...(bundle ? { bundle } : {}),
    main: `<div class="wiki-hero">
<h1>What we <em>agreed</em>.</h1>
<p class="wiki-lede">What we agreed and whether it's kept, one page per promise.</p>
</div>
${body}`,
  });

/** /wiki: every page in bundle order. */
export function renderWikiList(bundle: WikiBundle, config: DashboardConfig): string {
  const row = (p: WikiPage) => `<li class="promise">
<h2><a href="/wiki/${esc(p.slug)}">${esc(p.title)}</a></h2>
${state(p)}
${freshness(p)}
</li>`;
  return listPage(config, bundle.pages.length ? `<ul class="promises">${bundle.pages.map(row).join("\n")}</ul>` : `<p class="notice">No promises agreed yet.</p>`, bundle);
}

/** /wiki with no bundle to show: not copied yet, or not readable (P-2). */
export const renderWikiUnavailable = (why: "absent" | "bad", config: DashboardConfig): string =>
  listPage(config, `<p class="notice${why === "bad" ? " notice-bad" : ""}">${why === "absent" ? "The wiki hasn't been copied yet." : "The wiki could not be opened."}</p>`);

/** /wiki/:slug: one promise, or null when the bundle has no such page. */
export function renderWikiPage(slug: string, bundle: WikiBundle, config: DashboardConfig): string | null {
  const page = bundle.pages.find((p) => p.slug === slug);
  if (!page) return null;
  return shell({
    title: page.title,
    config,
    bundle,
    page,
    backToList: true,
    main: `<article class="page">
${pageBody(page, bundle, config)}</article>
${sourceList(page, bundle, config)}`,
  });
}

export const renderWikiNotFound = (bundle: WikiBundle, config: DashboardConfig): string =>
  shell({ config, bundle, main: `<div class="wiki-hero">\n<h1>There is no such page.</h1>\n<p class="wiki-lede">${ALL_PROMISES}</p>\n</div>` });

/** Requirement ID to the slugs of the pages that are its promise, for the dashboard's progress rows (D-3). */
export function promiseLinks(bundle: WikiBundle): Map<string, string[]> {
  const links = new Map<string, string[]>();
  for (const p of bundle.pages) for (const id of new Set(p.promises)) links.set(id, [...(links.get(id) ?? []), p.slug]);
  return links;
}
