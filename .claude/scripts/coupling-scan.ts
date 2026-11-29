/**
 * Coupling scan for the client-dashboard kit (#45, K-1): how much of chess-tutor, its owner, its
 * host and its process conventions is still written into the engine instead of the config?
 *
 *   node --no-warnings .claude/scripts/coupling-scan.ts           # summary + every hit
 *   node --no-warnings .claude/scripts/coupling-scan.ts --summary # counts only
 *   node --no-warnings .claude/scripts/coupling-scan.ts --json
 *   node --no-warnings .claude/scripts/coupling-scan.ts --max 0   # exit 1 if any name or convention hit
 *   node --no-warnings .claude/scripts/coupling-scan.ts --max 0 --include-vendor   # vendors count too
 *
 * Scans src/, scripts/ and .github/ (not tests, fixtures, snapshots, docs or the config itself).
 * Comment lines are skipped: an issue number or a project name in a developer comment doesn't
 * reach the client or tie the engine to a project. A phase 1 PR should only ever lower the count.
 *
 * A name is easy to find; a convention (a column called "Needs you", a workflow called "CI") is
 * what actually breaks on another project, so both are counted, separately. Vendor names (Render)
 * are reported but don't count toward --max unless --include-vendor: in the slim phase 1, Render
 * stays the deploy and page host (kit-plan.md §10); the DeployHost interface comes later.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, relative } from "node:path";

interface Rule {
  kind: "name" | "convention" | "vendor";
  id: string;
  pattern: RegExp;
  only?: RegExp; // limit the rule to matching file paths
}

export const RULES: Rule[] = [
  { kind: "name", id: "chess-tutor", pattern: /chess[- ]?tutor/i },
  { kind: "name", id: "daveharmswebdev", pattern: /daveharmswebdev/ },
  { kind: "vendor", id: "Render", pattern: /\bRender\b|RENDER_|api\.render\.com|onrender\.com/ },
  { kind: "convention", id: "column: Needs you", pattern: /Needs you/ },
  { kind: "convention", id: "column: In Review", pattern: /In Review/ },
  { kind: "convention", id: "column: In Progress", pattern: /In Progress/ },
  { kind: "convention", id: "status: Done", pattern: /["'`]Done["'`]/ },
  { kind: "convention", id: "label: from-you", pattern: /from-you/ },
  { kind: "convention", id: "kind: Epic", pattern: /["'`]Epic["'`]/ },
  { kind: "convention", id: "priority: P0-P3", pattern: /["'`]P[0-3]["'`]|P0[–-]P3/ },
  { kind: "convention", id: "workflow: CI", pattern: /["'`]CI["'`]/ },
  { kind: "convention", id: "branch: main", pattern: /["'`]main["'`]|ref[:=] ?main\b|base=main\b/ },
  { kind: "convention", id: "health: /api/health", pattern: /\/api\/health/ },
  { kind: "convention", id: "board number", pattern: /projectV2\(number: ?\d|PROJECT_NUMBER|number: ?5\b/ },
  { kind: "convention", id: "requirement IDs: FR-", pattern: /\bFR-\d|FR-\\d|"FR-"/ },
  // "#61" in text, or issue(59) building a link; not HTML entities like &#39;
  { kind: "convention", id: "issue number in page text", pattern: /(?<!&)#\d{1,3}\b|\bissue\(\d+\)/, only: /^src\/page\.ts$/ },
];

const SCAN = ["src", "scripts", ".github"];
const SKIP = /(^|\/)(node_modules|snapshots|test|fixtures)(\/|$)|dashboard\.config(\.schema)?\.json$/;
const COMMENT = /^\s*(\/\/|\*|\/\*|#(?!\d))/;

export interface Hit {
  rule: string;
  kind: Rule["kind"];
  file: string;
  line: number;
  text: string;
}

function files(root: string, dir: string): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(join(root, dir));
  } catch {
    return out;
  }
  for (const e of entries) {
    const rel = join(dir, e);
    if (SKIP.test(rel)) continue;
    if (statSync(join(root, rel)).isDirectory()) out.push(...files(root, rel));
    else if (/\.(ts|js|mjs|ya?ml|sh|json|css|html)$/.test(e)) out.push(rel);
  }
  return out;
}

export function scan(root: string): Hit[] {
  const hits: Hit[] = [];
  for (const file of SCAN.flatMap((d) => files(root, d)).sort()) {
    const lines = readFileSync(join(root, file), "utf8").split("\n");
    lines.forEach((text, i) => {
      if (COMMENT.test(text)) return;
      // Drop a trailing " // comment" (or " # comment" in YAML and shell); "https://" has no space before it.
      const code = /\.(ya?ml|sh)$/.test(file) ? text.replace(/\s#\s.*$/, "") : text.replace(/\s\/\/\s.*$/, "");
      for (const r of RULES) {
        if (r.only && !r.only.test(file)) continue;
        if (r.pattern.test(code)) hits.push({ rule: r.id, kind: r.kind, file, line: i + 1, text: text.trim().slice(0, 140) });
      }
    });
  }
  return hits;
}

const isEntry = process.argv[1] && /coupling-scan\.ts$/.test(process.argv[1]);
if (isEntry) {
  const args = process.argv.slice(2);
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const hits = scan(root);
  const maxArg = args.indexOf("--max");
  const max = maxArg >= 0 ? Number(args[maxArg + 1]) : undefined;

  if (args.includes("--json")) {
    console.log(JSON.stringify({ counted: hits.filter((h) => h.kind !== "vendor").length, vendor: hits.filter((h) => h.kind === "vendor").length, hits }, null, 2));
  } else {
    const byRule = new Map<string, Hit[]>();
    for (const h of hits) byRule.set(h.rule, [...(byRule.get(h.rule) ?? []), h]);
    const count = (k: Rule["kind"]) => hits.filter((h) => h.kind === k).length;
    console.log(`coupling-scan: ${count("name") + count("convention")} hits (${count("name")} names, ${count("convention")} conventions) in ${new Set(hits.filter((h) => h.kind !== "vendor").map((h) => h.file)).size} files · vendor, not counted: ${count("vendor")}`);
    for (const r of RULES) {
      const hs = byRule.get(r.id) ?? [];
      if (hs.length) console.log(`  ${String(hs.length).padStart(4)}  ${r.kind.padEnd(10)}  ${r.id}  (${[...new Set(hs.map((h) => relative(".", h.file)))].join(", ")})`);
    }
    if (!args.includes("--summary")) {
      console.log("");
      for (const h of hits) console.log(`${h.file}:${h.line}  [${h.rule}]  ${h.text}`);
    }
  }
  const counted = args.includes("--include-vendor") ? hits.length : hits.filter((h) => h.kind !== "vendor").length;
  if (max !== undefined && counted > max) process.exit(1);
}
