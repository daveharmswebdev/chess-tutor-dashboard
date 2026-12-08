// CI check (#74, P-1): wiki-bundle.json must be the app repo's wiki, unedited. Its bytes must match
// the checksum in wiki.source.json, and each page's text must be the app repo's own file at that
// commit. (The artifact it was copied from expires after 90 days, so it can't be fetched again.)
// The status, title and agreement are not compared: ci.yml refuses any pull request that changes these files.
// A config without the wiki, or a wiki not copied yet, has nothing to check.
// Usage: node --experimental-strip-types check-wiki-mirror.ts
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parseWikiBundle, wikiBody } from "../../src/wiki-bundle.ts";

const BUNDLE = "wiki-bundle.json";
const SOURCE = "wiki.source.json";

async function check(): Promise<string> {
  const config = JSON.parse(readFileSync("dashboard.config.json", "utf8"));
  if (config.modules.wiki !== true) return "The wiki is off in dashboard.config.json: nothing to check.";
  if (!existsSync(BUNDLE) && !existsSync(SOURCE)) return "The wiki hasn't been copied yet: nothing to check.";
  if (!existsSync(BUNDLE) || !existsSync(SOURCE)) throw new Error(`${BUNDLE} and ${SOURCE} belong together; one is missing.`);
  const bytes = readFileSync(BUNDLE);
  const source = JSON.parse(readFileSync(SOURCE, "utf8"));
  const repo: string = config.app.repo;
  if (source.repo !== repo) throw new Error(`${SOURCE} doesn't name ${repo}.`);
  const edited = `The wiki is copied from ${repo}; change it there.`;
  if (createHash("sha256").update(bytes).digest("hex") !== source.sha256) throw new Error(`${edited} ${BUNDLE} doesn't match the checksum in ${SOURCE}.`);
  const bundle = parseWikiBundle(bytes.toString("utf8"));
  if (bundle.commit !== source.commit) throw new Error(`${SOURCE} and ${BUNDLE} name different commits.`);
  const pages = [...bundle.pages, ...(bundle.guides ?? [])];
  for (const page of pages) {
    const res = await fetchRetry(`https://raw.githubusercontent.com/${repo}/${bundle.commit}/${page.path}`);
    if (!res.ok) throw new Error(`Could not fetch ${page.path} at ${repo}@${bundle.commit.slice(0, 7)} to compare (HTTP ${res.status}).`);
    if (wikiBody(await res.text()) !== page.markdown) throw new Error(`${edited} "${page.slug}" differs from ${page.path} at ${bundle.commit.slice(0, 7)}.`);
  }
  return `The wiki matches ${repo}@${bundle.commit.slice(0, 7)} (${pages.length} pages).`;
}

async function fetchRetry(url: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (res.status < 500 || attempt === 3) return res;
    } catch (e) {
      if (attempt === 3) throw e;
    }
    await new Promise((r) => setTimeout(r, attempt * 2000));
  }
}

try {
  console.log(await check());
} catch (e) {
  console.error(`::error file=${BUNDLE}::${(e as Error).message}`);
  process.exit(1);
}
