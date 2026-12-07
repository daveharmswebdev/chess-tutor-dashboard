/**
 * The dashboard's config (#46, K-1): everything that differs between one project's dashboard and
 * another's, read from dashboard.config.json and checked against dashboard.config.schema.json.
 * Like src/types.ts, this is a contract the coordinator owns: fetchers, page, server and workflows
 * read these values instead of hardcoding chess-tutor's.
 *
 * An invalid config never half-works (K-5, P-2): loadConfig throws a ConfigError whose message
 * says, in plain words, which file is wrong and how. Nothing secret is ever in the config (P-6).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";

export interface DashboardConfig {
  schemaVersion: 1;
  project: { name: string };
  dashboard: { repo: string; branch: string; timezone: string; mergeEvent: string };
  app: {
    repo: string;
    branch: string;
    ciWorkflow: string;
    health: { path: string; reportsCommit: boolean };
    /** Absent: deploy status is shown as not connected (P-2). */
    render?: { service: string };
  };
  board: {
    owner: string;
    ownerType: "user";
    number: number;
    /** inReview is absent on a board with no such column. */
    status: { needsYou: string; inProgress: string; inReview?: string; upNext: string; done: string };
    fromClientLabel: string;
    epicKind: string;
    /** Most urgent first. */
    priorities: string[];
  };
  /** issueLine (#43): the label of the issue-body line that lists the IDs an issue works on ("Implements"). Absent: every ID an issue mentions counts. */
  requirements: { idPattern: string; issueLine?: string };
  clientNote: { heading: string };
  modules: { progress: boolean; demo: boolean; events: boolean; usage?: boolean; uptime?: boolean; /** The wiki at /wiki (#74, D-9), copied from app.repo. */ wiki?: boolean };
  /** Present when modules.progress is on. */
  glossary?: { mirror: { repo: string; path: string } };
  /** Present when modules.demo is on. */
  demo?: { workspace: string; command: string; video: string };
  /** Present when modules.events is on. */
  events?: { path: string };
  /** Present when modules.usage is on (#7). pricing: path in the app repo of the per-model prices behind spend. */
  usage?: { path: string; pricing?: string };
  /** Present when modules.uptime is on (#2). monitorId: the monitor's ID; statusPage: its public status page (the link, P-4); since: the day monitoring began (YYYY-MM-DD in dashboard.timezone), so the window never reaches back before it. The API key is the UPTIME_API_KEY secret, never here. */
  uptime?: { provider: "uptimerobot"; monitorId: number; statusPage: string; since?: string };
  page: {
    prTitleNote: string;
    upcoming: Array<{ label: string; title: string; text: string; issue: number; untilSnapshotHas?: "demo" | "usage" }>;
  };
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

const root = fileURLToPath(new URL("..", import.meta.url));
/** The repo's own config. DASHBOARD_CONFIG points elsewhere (tests, a pilot's copy). */
export const DEFAULT_CONFIG_PATH = `${root}dashboard.config.json`;
const SCHEMA_PATH = `${root}dashboard.config.schema.json`;

let validate: ReturnType<Ajv2020["compile"]> | undefined;
function validator() {
  validate ??= new Ajv2020({ allErrors: true, strict: false }).compile(JSON.parse(readFileSync(SCHEMA_PATH, "utf8")));
  return validate;
}

const describe = (e: ErrorObject) => {
  const where = e.instancePath || "(top level)";
  if (e.keyword === "additionalProperties") return `${where} has an unknown field "${(e.params as { additionalProperty: string }).additionalProperty}"`;
  if (e.keyword === "required") return `${where} is missing "${(e.params as { missingProperty: string }).missingProperty}"`;
  if (e.keyword === "if") return null; // the "then" error that follows says what's missing
  return `${where} ${e.message ?? "is not valid"}`;
};

/** Parse and check a config's text. `source` names the file in error messages. */
export function parseConfig(text: string, source = "dashboard.config.json"): DashboardConfig {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new ConfigError(`${source} is not valid JSON (${(err as Error).message}).`);
  }
  const v = validator();
  if (!v(data)) {
    const problems = [...new Set((v.errors ?? []).map(describe).filter((p): p is string => p !== null))];
    throw new ConfigError(`${source} is not a valid dashboard config: ${problems.join("; ")}.`);
  }
  const config = data as DashboardConfig;
  try {
    new RegExp(config.requirements.idPattern);
  } catch {
    throw new ConfigError(`${source}: requirements.idPattern is not a valid regular expression.`);
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: config.dashboard.timezone });
  } catch {
    throw new ConfigError(`${source}: dashboard.timezone "${config.dashboard.timezone}" is not a known time zone.`);
  }
  return config;
}

/** Read and check the config at `path` (default: DASHBOARD_CONFIG, else the repo's dashboard.config.json). */
export function loadConfig(path: string = process.env.DASHBOARD_CONFIG || DEFAULT_CONFIG_PATH): DashboardConfig {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    throw new ConfigError(code === "ENOENT" ? `The dashboard config ${path} does not exist.` : `The dashboard config ${path} could not be read (${code ?? "error"}).`);
  }
  return parseConfig(text, path === DEFAULT_CONFIG_PATH ? "dashboard.config.json" : path);
}

/** The requirement ID pattern as a global RegExp, for matchAll and match. */
export const requirementPattern = (config: DashboardConfig): RegExp => new RegExp(config.requirements.idPattern, "g");

/** Board statuses that count as "we're handling it", in order: in progress, then in review when the board has it. */
export const handlingStatuses = (config: DashboardConfig): string[] =>
  [config.board.status.inProgress, config.board.status.inReview].filter((s): s is string => s !== undefined);
