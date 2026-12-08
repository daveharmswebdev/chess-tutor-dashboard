// Refuses a wiki bundle the page couldn't show, or one built at another commit (#74, P-2).
// Usage: node --experimental-strip-types validate-wiki.ts <file> <full sha>. Exit 1 with the reason.
import { readFileSync } from "node:fs";
import { parseWikiBundle } from "../../src/wiki-bundle.ts";

try {
  const [file, sha] = process.argv.slice(2);
  const bundle = parseWikiBundle(readFileSync(file!, "utf8"));
  if (bundle.commit !== sha) throw new Error(`the bundle is for ${bundle.commit}, not ${sha}`);
  console.log(`Valid: ${bundle.pages.length + (bundle.guides?.length ?? 0)} wiki pages.`);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
