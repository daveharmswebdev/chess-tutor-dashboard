/**
 * The wiki at /wiki (#74, D-9): pages printed word for word (P-1), honest states (P-2, P-7), every
 * source linked (P-4), behind the password (O-2), and nothing in a page's Markdown can inject HTML.
 * buildApp + inject() with temporary bundle files: no port, no network.
 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig, type DashboardConfig } from "../../src/config.ts";
import { buildApp, type AppOptions } from "../../src/server.ts";
import type { Snapshot } from "../../src/types.ts";
import { renderWikiPage } from "../../src/wiki.ts";
import { parseWikiBundle, type WikiBundle, type WikiPage } from "../../src/wiki-bundle.ts";

const PASSWORD = "test-only-password";
const auth = { authorization: `Basic ${Buffer.from(`client:${PASSWORD}`).toString("base64")}` };
const text = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const real = (): WikiBundle => JSON.parse(text("../fixtures/wiki/bundle.json")) as WikiBundle;
const snapshot = (): Snapshot => JSON.parse(text("../fixtures/snapshot.json")) as Snapshot;
const config = (name: string): DashboardConfig => loadConfig(new URL(`../fixtures/config/${name}.json`, import.meta.url).pathname);
const chess = () => config("chess-tutor");
const REPO = "https://github.com/daveharmswebdev/chess-tutor";
const COMMIT = real().commit;
const BLOB = `${REPO}/blob/${COMMIT}`;

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "dashboard-wiki-"));
  dirs.push(dir);
  return dir;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** GET `url` with this bundle: an object, raw file text, or null for no file. */
async function get(url: string, bundle: WikiBundle | string | null, opts: Partial<AppOptions> = {}) {
  const snap = snapshot();
  const dir = tempDir();
  const snapshotsDir = join(dir, "snapshots");
  mkdirSync(snapshotsDir);
  writeFileSync(join(snapshotsDir, `${snap.date}.json`), JSON.stringify(snap));
  const wikiBundlePath = join(dir, "wiki-bundle.json");
  if (bundle !== null) writeFileSync(wikiBundlePath, typeof bundle === "string" ? bundle : JSON.stringify(bundle));
  const app = await buildApp({ password: undefined, snapshotsDir, wikiBundlePath, config: chess(), ...opts });
  try {
    return await app.inject({ url });
  } finally {
    await app.close();
  }
}

/** The real bundle's page with changes, then any further pages. */
const withPage = (...changes: Array<Partial<WikiPage>>): WikiBundle => {
  const b = real();
  return { ...b, pages: changes.map((c) => ({ ...b.pages[0]!, ...c })) };
};
const sources = (...keys: string[]): Partial<WikiPage> => ({
  affirmed: { ...real().pages[0]!.affirmed, fingerprints: Object.fromEntries(keys.map((k) => [k, "x"])) },
});
const pageHtml = async (...changes: Array<Partial<WikiPage>>) => {
  const res = await get("/wiki/game-survival", withPage(...changes));
  expect(res.statusCode).toBe(200);
  return res.body;
};
/** The article's HTML, minus the one state tag the template writes, so onlySafeTags can stay strict about what Markdown makes. */
const article = (html: string) => /<article[^>]*>([\s\S]*?)<\/article>/.exec(html)![1]!.replace(/<span class="state state-(?:kept|at-risk|not-yet)">(?:kept|at risk|not yet)<\/span>\n/, "");
const md = async (markdown: string, ...more: Array<Partial<WikiPage>>) => article(await pageHtml({ markdown: `# Head\n\n${markdown}` }, ...more));
const sourceItems = (html: string) => [...(/<section class="sources"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "").matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1]!);
const link = (href: string, label: string) => `<a href="${href}" rel="noopener noreferrer">${label}</a>`;
const decode = (s: string) => s.replace(/&(lt|gt|quot|#39|amp);/g, (_, e: string) => ({ lt: "<", gt: ">", quot: '"', "#39": "'", amp: "&" })[e]!);

/** Every tag in the HTML must be one the renderer writes itself, with only the attributes it writes. */
function onlySafeTags(html: string) {
  const ok = /^<(?:\/?(?:h[1-6]|p|ul|ol|li|strong|em|del|blockquote|pre|code|table|thead|tbody|tr|th|td|details|summary)|\/div|\/a|br|hr|details open|p class="freshness(?: out-of-date)?"|pre tabindex="0"|div class="scroll" tabindex="0"|a href="(?:https?:\/\/|\/wiki\/|#)[^"<>]*"(?: title="[^"<>]*")? rel="noopener noreferrer")>$/;
  for (const [tag] of html.matchAll(/<[^>]*>?/g)) expect(tag).toMatch(ok);
}

describe("auth (O-2, P-6)", () => {
  for (const [url, code] of [["/wiki", 200], ["/wiki/", 200], ["/wiki/game-survival", 200], ["/wiki/game-survival/", 200], ["/wiki/nope", 404], ["/wiki.css", 200], ["/wiki/a/b", 404]] as const) {
    it(`${url} is 401 without the password, ${code} with it`, async () => {
      const dir = tempDir();
      const wikiBundlePath = join(dir, "b.json");
      writeFileSync(wikiBundlePath, JSON.stringify(real()));
      const app = await buildApp({ password: PASSWORD, snapshotsDir: dir, wikiBundlePath, config: chess() });
      const closed = await app.inject({ url });
      expect(closed.statusCode).toBe(401);
      expect(closed.body).not.toContain("game survives");
      expect((await app.inject({ url, headers: auth })).statusCode).toBe(code);
      await app.close();
    });
  }
});

describe("promise page", () => {
  it("prints every line of the real page word for word, without section markers", async () => {
    const html = (await get("/wiki/game-survival", real())).body;
    const plain = decode(article(html).replace(/<[^>]+>/g, ""));
    const lines = real().pages[0]!.markdown.split("\n").filter((l) => l.trim() && !l.startsWith("<!--")).map((l) => l.replace(/^(#+|-) /, ""));
    expect(lines.length).toBeGreaterThan(10);
    for (const l of lines) expect(plain).toContain(l);
    expect(html).not.toContain("section:");
    onlySafeTags(article(html));
  });

  it("puts freshness directly under the headline, unmarked when current", async () => {
    const html = (await get("/wiki/game-survival", real())).body;
    expect(html).toMatch(/<h1>A game survives a refresh, a restart or an update: kept<\/h1>\s*<p class="freshness">Current as of 8256390, affirmed 6 Dec 2026 by The owner<\/p>\s*<span class="state state-kept">kept<\/span>\s*<p>If you refresh/);
    expect(html.match(/<h1/g)).toHaveLength(1);
  });

  it("marks an out-of-date page and prints its freshness word for word (P-7)", async () => {
    const out = withPage({ status: "out-of-date", freshness: "Out of date: issue #8 & 2 sources changed since 6 Dec 2026" });
    const line = '<p class="freshness out-of-date">Out of date: issue #8 &amp; 2 sources changed since 6 Dec 2026</p>';
    expect((await get("/wiki/game-survival", out)).body).toMatch(new RegExp(`</h1>\\s*${line}`));
    expect((await get("/wiki", out)).body).toContain(line);
  });

  it("without a leading # headline, the bundle's title heads the page", async () => {
    expect(await pageHtml({ markdown: "Just words." })).toMatch(/<h1>A game survives a refresh, a restart or an update<\/h1>\s*<p class="freshness">.*<\/p>\s*<span class="state state-kept">kept<\/span>\s*<p>Just words\.<\/p>/);
  });

  it("finds the headline after a section marker and leaves other comments visible", async () => {
    const html = article(await pageHtml({ markdown: "<!-- section: top -->\n# Head\n\n<!-- a note -->\n" }));
    expect(html).toMatch(/^\s*<h1>Head<\/h1>\s*<p class="freshness">/);
    expect(html).toContain("&lt;!-- a note --&gt;");
  });

  it("lists the real page's 8 sources in order, each linked (P-4)", async () => {
    const html = (await get("/wiki/game-survival", real())).body;
    expect(html).toContain("<h2>Sources</h2>");
    expect(sourceItems(html)).toEqual([
      link(`${BLOB}/docs/requirements.md`, "NFR-14"),
      link(`${REPO}/issues/47`, "issue #47"),
      link(`${REPO}/pull/48`, "PR #48"),
      ...["apps/web/test/survival.test.ts", "apps/web/e2e/refresh.spec.ts", "apps/server/test/rare-moments.test.ts"].map((p) => link(`${BLOB}/${p}`, p)),
      link(`${REPO}/pull/134`, "PR #134"),
      link(`${REPO}/issues/8`, "issue #8"),
    ]);
  });

  it("labels glossary, pointer and external sources", async () => {
    expect(sourceItems(await pageHtml(sources("glossary:FR-1", "file:config/a b.json#/x/y", "external:https://example.com/?a=1&b=2")))).toEqual([
      link(`${BLOB}/docs/glossary.json`, "the glossary wording of FR-1"),
      link(`${BLOB}/config/a%20b.json`, "/x/y in config/a b.json"),
      link("https://example.com/?a=1&amp;b=2", "https://example.com/?a=1&amp;b=2"),
    ]);
  });

  it("prints an unknown or unsafe source as plain escaped text", async () => {
    const keys = ["external:javascript:alert(1)", "external:JaVaScRiPt:alert(1)", "external://evil.com", "file:../../evil", "file:/etc/passwd", "file:a\\..\\b", "file:a/\ud800", "file:", "issue:1/../../x", "issue:abc", "pr:", 'mystery:"><script>x</script>', "no-kind", 'requirement:<img src=x onerror="a">'];
    const items = sourceItems(await pageHtml(sources(...keys)));
    expect(items).toHaveLength(keys.length);
    for (const i of items) expect(i).not.toMatch(/[<>]/);
    expect(items).toContain("mystery:&quot;&gt;&lt;script&gt;x&lt;/script&gt;");
  });

  it("links back, and to where it was copied from (P-4), and never claims no AI (P-1)", async () => {
    for (const url of ["/wiki", "/wiki/game-survival", "/wiki/nope"]) {
      const html = (await get(url, real())).body;
      expect(html).toContain('<a href="/">The dashboard</a>');
      expect(html).toContain(link(`${REPO}/tree/${COMMIT}`, "Copied from daveharmswebdev/chess-tutor at 8256390"));
      expect(html).not.toMatch(/written by AI|Every fact on this page/);
      expect(html).not.toContain("<script");
      expect(html.includes(link(`${BLOB}/docs/wiki/game-survival.md`, "This page's file"))).toBe(url === "/wiki/game-survival");
      expect(html.includes('<a href="/wiki">All promises</a>')).toBe(url !== "/wiki");
    }
  });
});

describe("list", () => {
  it("has the fixed wording", async () => {
    const res = await get("/wiki", real());
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.body).toContain("<title>Chess Tutor · The wiki</title>");
    expect(res.body).toContain("<h1>What we <em>agreed</em>.</h1>");
    expect(res.body).toContain("What we agreed and whether it's kept, one page per promise.");
  });

  it("shows every page in bundle order with its state in words and its freshness", async () => {
    const html = (await get("/wiki", withPage({ slug: "z", title: "Zed" }, { slug: "a", title: "Ay", state: "at-risk" }, { slug: "m", title: "Em", state: "not-yet", freshness: "F3" }))).body;
    const rows = [...html.matchAll(/<li class="promise">([\s\S]*?)<\/li>/g)].map((m) => m[1]!.replace(/<a href="([^"]*)">/, "$1 ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    expect(rows).toEqual([
      "/wiki/z Zed kept Current as of 8256390, affirmed 6 Dec 2026 by The owner",
      "/wiki/a Ay at risk Current as of 8256390, affirmed 6 Dec 2026 by The owner",
      "/wiki/m Em not yet F3",
    ]);
  });
});

describe("honest states (P-2)", () => {
  const unagreed = JSON.stringify({ ...real(), pages: [{ ...real().pages[0], affirmed: null }] });
  const cases: Array<[string, WikiBundle | string | null, number, string]> = [
    ["no pages", { ...real(), pages: [] }, 200, "No promises agreed yet."],
    ["no file", null, 200, "The wiki hasn't been copied yet."],
    ["malformed JSON", "{", 503, "The wiki could not be opened."],
    ["a page nobody agreed", unagreed, 503, "The wiki could not be opened."],
  ];
  for (const [name, bundle, code, words] of cases) {
    it(`${name}: ${words}`, async () => {
      const logged: string[] = [];
      const res = await get("/wiki", bundle, { logger: { level: "error", stream: { write: (m) => void logged.push(m) } } });
      expect(res.statusCode).toBe(code);
      expect(res.body).toContain(words);
      for (const other of cases) if (other[3] !== words) expect(res.body).not.toContain(other[3]);
      expect(logged.length > 0).toBe(code === 503);
    });
    it(`${name}: the dashboard still renders, with the wiki link and no promise links`, async () => {
      const res = await get("/", bundle);
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain(">The wiki</a>");
      expect(res.body).not.toContain(">Promise</a>");
    });
  }

  it("a page of a missing or bad wiki says the same", async () => {
    const absent = await get("/wiki/game-survival", null);
    expect([absent.statusCode, absent.body.includes("The wiki hasn't been copied yet.")]).toEqual([404, true]);
    const bad = await get("/wiki/game-survival", "{");
    expect([bad.statusCode, bad.body.includes("The wiki could not be opened.")]).toEqual([503, true]);
  });

  for (const slug of ["nope", "__proto__", "..%2f..%2fpackage.json", "%3Cscript%3E"]) {
    it(`unknown slug ${slug} is 404`, async () => {
      const res = await get(`/wiki/${slug}`, real());
      expect(res.statusCode).toBe(404);
      expect(res.body).toContain("There is no such page.");
      expect(res.body).not.toContain("<script");
    });
  }
});

describe("hostile Markdown cannot inject", () => {
  const hostile = [
    "<script>alert(1)</script>", "text <script>alert(1)</script> more", "<img src=x onerror=alert(1)>", 'a <b onclick="x">b</b>',
    "<details ontoggle=alert(1)>x</details>", "<DETAILS>", "<summary onclick=x>", "<details open onclick=x>", "<svg/onload=x>", "<iframe src='x'></iframe>", "<style>*{}</style>", "<pre><b>x</b></pre>",
    "<details><script>x</script><summary><img src=x onerror=x></summary></details>",
    '![a"<b>](javascript:alert(1) "t")', "![x](https://evil.example/a.png)",
    "`<script>x</script>`", '```"><script>\n<script>x</script>\n```', "    <script>x</script>",
    "- item <script>x</script>", "- <img src=x onerror=x>", "| <script>x</script> | b |\n| - | - |\n| <img onerror=x> | c |",
    "[a](javascript:alert(1))", "[a](JaVaScRiPt:alert(1))", "[a](data:text/html,x)", "[a](vbscript:x)", "[a](javascript&colon;alert(1))", "[a](&#106;avascript:alert(1))", "[a](java&#x09;script:x)", "[a](&amp;#106;avascript:x)",
    "[a](<java\tscript:x>)", "[a](\u0001javascript:x)", "[a](//evil.example)", "[a](\\\\\\\\evil.example)", "[a](/\\\\evil.example)", "[a](https:evil.example)", "[a]()", "[a](../../../../evil)", "[a](%2e%2e/%2e%2e/%2e%2e/evil)", "[a](%5cevil)", "[a](%zz)", "[a](/%2fevil.example)",
    "<javascript:alert(1)>", "[a][r]\n\n[r]: javascript:alert(1)",
    '[a](https://ok.example/"onmouseover="x)', "[a](https://ok.example 'x\" onclick=\"y')", "[<img src=x onerror=x>](https://ok.example)", '[a](#"onclick=x)', '[a](x.md?"onclick="y#"z)',
    "<!-- section: x --><script>x</script>", "<!-- section: x\n--><script>y</script>", "<![CDATA[ <script>x</script> ]]>", "<?php <script>x</script> ?>", "\\<script>x\\</script>", "# h <script>x</script>",
  ];
  for (const h of hostile) {
    it(JSON.stringify(h), async () => {
      const html = await md(h);
      onlySafeTags(html);
      for (const [, href] of html.matchAll(/<a href="([^"]*)"/g)) expect(href).toMatch(/^(https:\/\/ok\.example|https:\/\/github\.com\/daveharmswebdev\/chess-tutor\/blob\/[0-9a-f]{40}\/(?!.*\.\.)|#)/);
    });
  }

  it("a refused link prints its text and its escaped address", async () => {
    const html = await md("[click **me**](javascript:a'b)");
    expect(html).toContain("click <strong>me</strong> (javascript:a&#39;b)");
    expect(html).not.toContain("<a ");
  });
  it("an image prints as text", async () => {
    expect(await md("![a board](x.png)")).toContain("[image: a board (x.png)]");
  });
  it("an entity in text stays as it is; a lone & is escaped", async () => {
    expect(await md("a &lt;b&gt; & c")).toContain("a &lt;b&gt; &amp; c");
  });
  it("a hostile title and freshness are escaped on the list and the page", async () => {
    const x = '"><script>x</script>';
    const b = withPage({ title: x, freshness: x, markdown: "words" });
    for (const url of ["/wiki", "/wiki/game-survival"]) {
      const html = (await get(url, b)).body;
      expect(html).not.toContain("<script");
      expect(html).toContain('<p class="freshness">&quot;&gt;&lt;script&gt;x&lt;/script&gt;</p>');
    }
  });
});

describe("Markdown that should work", () => {
  it("details and summary, folded or open", async () => {
    expect((await md("<details>\n<summary>More</summary>\n\nHidden **words**\n\n</details>")).replace(/\n/g, "")).toContain("<details><summary>More</summary><p>Hidden <strong>words</strong></p></details>");
    expect(await md("<details open><summary>More</summary>x</details>")).toContain("<details open><summary>More</summary>x</details>");
  });
  it("tables and code scroll inside themselves; lists and emphasis render", async () => {
    const html = await md("| A | B |\n| - | - |\n| *1* | `2<` |\n\n1. one\n2. two\n\n- **x** and *y*\n\n```ts\na < b && c\n```");
    expect(html).toContain('<div class="scroll" tabindex="0"><table>');
    expect(html).toContain("<td><code>2&lt;</code></td>");
    expect(html.replace(/\n/g, "")).toContain("<ol><li>one</li><li>two</li></ol>");
    expect(html).toContain("<strong>x</strong> and <em>y</em>");
    expect(html).toContain('<pre tabindex="0"><code>a &lt; b &amp;&amp; c');
  });

  const other = { slug: "other", path: "docs/wiki/deep/other-page.md" };
  for (const [href, out] of [
    ["https://example.com/a?b=1&c=2", "https://example.com/a?b=1&amp;c=2"],
    ["deep/other-page.md", "/wiki/other"],
    ["./deep/../deep/other-page.md#part", "/wiki/other#part"],
    ["/docs/wiki/deep/other-page.md", "/wiki/other"],
    ["../requirements.md#x", `${BLOB}/docs/requirements.md#x`],
    ["../../apps/web/a%20b.ts", `${BLOB}/apps/web/a%20b.ts`],
    ["#part", "#part"],
  ] as const) {
    it(`link ${href}`, async () => {
      expect(await md(`[go](${href})`, other)).toContain(link(out, "go"));
    });
  }
});

describe("the dashboard", () => {
  it("links only the progress row a page is the promise for", async () => {
    const html = (await get("/", real())).body;
    expect(html.match(/>Promise<\/a>/g)).toHaveLength(1);
    expect(html).toMatch(/<span class="rid">NFR-14<\/span> <a href="\/wiki\/game-survival"[^>]*>Promise<\/a>/);
    expect((await get("/", withPage({ promises: ["OTHER-1"] }))).body).not.toContain(">Promise</a>");
  });

  it("changes by the wiki link alone; with the module off it has no wiki at all", async () => {
    const c = chess();
    delete c.modules.wiki;
    const now = () => new Date(snapshot().generatedAt);
    const off = (await get("/", real(), { config: c, now })).body;
    const on = (await get("/", null, { now })).body;
    const wikiLink = /\n *<a href="\/wiki"[^>]*>The wiki<\/a>/;
    expect(on).toMatch(wikiLink);
    expect(on.replace(wikiLink, "")).toBe(off);
    expect(off).not.toContain("/wiki");
  });

  it("another project without the wiki: /wiki is 404 and the dashboard has no wiki link", async () => {
    const c = config("my-team-is-better");
    for (const url of ["/wiki", "/wiki/", "/wiki/game-survival"]) expect((await get(url, real(), { config: c })).statusCode).toBe(404);
    const res = await get("/", real(), { config: c });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain("/wiki");
  });
});

describe("a promise page says whether it's kept (D-9, P-7)", () => {
  it.each([["kept", "kept"], ["at-risk", "at risk"], ["not-yet", "not yet"]] as const)("%s, even when its headline doesn't", (state, words) => {
    const bundle = parseWikiBundle(readFileSync(new URL("../fixtures/wiki/bundle.json", import.meta.url), "utf8"));
    const page = { ...bundle.pages[0]!, state, markdown: "# A headline\n\nText.\n" };
    const html = renderWikiPage(page.slug, { ...bundle, pages: [page] }, loadConfig())!;
    expect(html).toContain(`<span class="state state-${state}">${words}</span>`);
  });
});
