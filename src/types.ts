/**
 * The shape of one day's committed snapshot (snapshots/YYYY-MM-DD.json).
 * Every field is a fact copied from an API or a committed file. Nothing here is AI-written.
 */

export interface Link {
  label: string;
  url: string;
}

export interface Snapshot {
  schemaVersion: 1;
  date: string; // YYYY-MM-DD in DASHBOARD_TZ
  generatedAt: string; // ISO timestamp
  timezone: string;
  run: Link | null; // the GitHub Actions run that produced this snapshot, if any
  repo: string; // owner/name of the project being reported on
  status: Status;
  digest: Digest;
  // Progress vs plan (D-3). Absent: the progress module is off (#49, modules.progress false), so the
  // page shows no progress section. Every snapshot before #49 has it.
  progress?: Progress;
  // The evening demo video (#6, D-6). Absent: the snapshot predates the feature (no panel).
  // null: no demo has been recorded for this date yet (today: "not run yet"; earlier day: "none ran").
  demo?: Demo | null;
  // Today's planned demo recording start (#29, D-6): ISO timestamp of DEMO_TIME in DEMO_TZ on this
  // snapshot's date (repo variables, default 16:00 America/Chicago). Shown while no demo has run yet.
  // Absent on snapshots from before #29.
  demoPlannedAt?: string;
  // Where this snapshot's requirement wording came from (#21, P-4): the chess-tutor commit whose
  // docs/glossary.json the dashboard's glossary.json mirrors (recorded in glossary.source.json).
  // Absent: the snapshot predates #21, or glossary.source.json was missing when it was built.
  glossarySource?: GlossarySource;
  // What the app did on this snapshot's date (#20, D-8), from chess-tutor's GET /ops/events.
  // Absent: the snapshot predates #20.
  appEvents?: AppEvents;
  // The app's usage and AI cost for one UTC day (#7, D-7), from chess-tutor's GET /ops/daily-stats.
  // Absent: the usage module is off, or the snapshot predates #7.
  usage?: Usage;
}

/**
 * The app's own usage counts for one whole UTC day (#7, D-7, FR-29), copied from the app's daily
 * stats endpoint (config.usage.path). The app splits every count into real use ("player") and the
 * dashboard's own demo recordings ("demo"); both are kept, as the app sent them (P-1).
 */
export interface Usage {
  checkedAt: string; // ISO timestamp the endpoint was read
  // null when the stats couldn't be read (see `unavailable`).
  stats: UsageStats | null;
  unavailable: string | null; // why stats is null, in plain words (P-2)
  // Where the per-model prices behind spendUsd live, e.g.
  // https://github.com/<app repo>/blob/<branch>/config/models.json (P-4). null: not configured.
  pricesUrl: string | null;
}

/** GET /ops/daily-stats response, version 1 (chess-tutor packages/chess-core/src/api.ts DailyStats). */
export interface UsageStats {
  version: 1;
  date: string; // the UTC day YYYY-MM-DD the counts cover
  generatedAt: string; // ISO timestamp, the app's
  player: UsageCounts; // real use of the app
  demo: UsageCounts; // the dashboard's own demo recordings (FR-28)
}

export interface UsageCounts {
  gamesStarted: number;
  tutorReplies: number; // tutor asks that ended with a validated reply
  tutorLatencyMs: { p50: number | null; p95: number | null }; // null when there were no replies
  // Failures by the app's category code (e.g. "invalid_reply", "bot_failed"), zero counts left out.
  // Codes are never shown on the page as they are (P-7): the page shows the total.
  errors: Record<string, number>;
  claude: {
    requests: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadInputTokens: number;
    cacheCreationInputTokens: number;
    // USD, 4 decimals: the app's estimate, tokens priced at the per-model prices in its config
    // (see Usage.pricesUrl). Not an invoice.
    spendUsd: number;
  };
}

/**
 * The app's own event record for this snapshot's date (#20, D-8, FR-31). Events are the ones whose
 * `at` falls on `Snapshot.date` in `Snapshot.timezone`, in time order, demo events left out (FR-28).
 */
export interface AppEvents {
  checkedAt: string; // ISO timestamp the feed was read
  // null when the feed couldn't be read (see `unavailable`); [] means it was read and nothing happened.
  events: AppEvent[] | null;
  unavailable: string | null; // why events is null, in plain words (P-2)
  // Events left out because their code has no client wording in glossary.json's `events` (P-7).
  unworded: number;
}

export interface AppEvent {
  at: string; // ISO timestamp, from the app
  code: string; // the app's event code, e.g. "tutor.reply" (never shown on the page)
  label: string; // glossary.json events[].label for this code, word for word (P-1)
  latencyMs?: number; // tutor.reply: how long the answer took
  commit?: string; // deploy.live: the full commit sha that went live
  commitUrl?: string; // deploy.live: https://github.com/<repo>/commit/<commit> (P-4)
}

export interface GlossarySource {
  repo: string; // owner/name, e.g. "daveharmswebdev/chess-tutor"
  path: string; // the file in that repo, e.g. "docs/glossary.json"
  commit: string; // full commit sha the mirror copied it at
  url: string; // https://github.com/<repo>/blob/<commit>/<path>
}

/**
 * One run of chess-tutor's guided demo against the live app, recorded by the Demo Action (#6).
 * Every field is copied from the run: its outcome, the version the live app reported, the
 * uploaded video's address and chess-tutor's own failure step.
 */
export interface Demo {
  outcome: "success" | "failure";
  recordedAt: string; // ISO timestamp, when the run finished
  version: string | null; // full chess-tutor commit sha the live app reported; null if never confirmed
  versionUrl: string | null; // https://github.com/<repo>/commit/<version>
  // Failure only: <step> from chess-tutor's "demo stopped at <step>: <reason>", word for word.
  // null when the run succeeded or the failure named no step (the dashboard's own steps never set it).
  step: string | null;
  videoUrl: string | null; // the GitHub Release asset (full or partial video); null when none was saved
  run: Link; // the Actions run that recorded it ({ label: "Run <id>", url })
  // Scheduled runs only (#22, D-6, P-7). at: when today's recording was planned to start (ISO,
  // from the DEMO_TIME/DEMO_TZ repo variables). late: the run started more than 30 minutes after
  // that. Absent on manual runs and on snapshots from before #22.
  planned?: { at: string; late: boolean };
}

export interface Status {
  appUrl: string | null;
  health: {
    checkedAt: string;
    ok: boolean;
    httpStatus: number | null;
    ms: number | null;
    error: string | null;
  } | null;
  deploy: {
    status: string; // Render deploy status, e.g. "live", "build_failed"
    commit: string | null;
    commitMessage: string | null;
    commitUrl: string | null;
    finishedAt: string | null;
  } | null;
  deployUnavailable: string | null; // why deploy is null, in plain words
  ci: {
    conclusion: string | null; // "success", "failure", ...
    url: string;
    finishedAt: string;
    commit: string;
  } | null;
  // How reliably the app was up over the last few days, from an external monitor (#2, D-1, O-3).
  // Absent: the uptime module is off, or the snapshot predates #2.
  uptime?: Uptime;
}

/**
 * The app's uptime over a window ending when the snapshot was built, as an external monitor reported
 * it (#2, O-3: outside the Action and outside Render). Copied from the monitor's API, never computed
 * from the dashboard's own health checks (P-1).
 */
export interface Uptime {
  checkedAt: string; // ISO timestamp the monitor's API was read
  provider: "uptimerobot";
  // Calendar days the window covers, counting the snapshot's own date: 1 on the day monitoring began
  // (config.uptime.since), then 2, ... up to 7. Snapshots before this rule always say 7.
  days: number;
  // null when the monitor couldn't be read (see `unavailable`).
  stats: UptimeStats | null;
  unavailable: string | null; // why stats is null, in plain words (P-2)
  url: string; // the monitor's public status page, the source to link (P-4)
}

/** UptimeRobot v3 GET /monitors/{id}/stats/uptime (MonitorUptimeStatsDto), copied field by field. */
export interface UptimeStats {
  ratio: number; // uptime percentage 0-100, as reported (`uptime`); not rounded
  downtimeSeconds: number; // `total_downtime_seconds`
  incidents: number; // `incident_count`
  from: string; // ISO, the window the monitor reported on (`from`)
  to: string; // ISO (`to`)
}

export interface ShippedPr {
  number: number;
  title: string;
  url: string;
  mergedAt: string;
  clientNote: string | null; // from the PR's "Client note" section, word for word
  requirements: string[];
}

export interface BoardItem {
  number: number;
  title: string;
  url: string;
  status: string | null;
  priority: string | null;
  kind: string | null;
  fromClient: boolean; // carries the "from-you" label
}

export interface Digest {
  windowStart: string;
  shippedToday: ShippedPr[];
  shippedThisWeek: ShippedPr[];
  needsYou: BoardItem[];
  inProgress: BoardItem[];
  upNext: BoardItem[];
  boardUrl: string;
}

export interface RequirementProgress {
  id: string;
  label: string;
  group: string;
  state: "shipped" | "in-progress" | "not-started";
  prs: number[];
  // Old snapshots: open issues naming the ID. With Progress.rule "every-issue-done":
  // board issues naming the ID whose Status is not "Done".
  openIssues: number[];
  // Board issues naming the ID whose Status is "Done" (present when Progress.rule is set).
  doneIssues?: number[];
  // Of openIssues, those whose GitHub state is CLOSED (closed but never marked Done, #14).
  // Absent (older snapshots): unknown, so every openIssues entry is labelled open.
  closedIssues?: number[];
}

export interface Progress {
  requirements: RequirementProgress[];
  shipped: number;
  inProgress: number;
  total: number;
  // How `state` was decided. Absent (older snapshots): "shipped" once a merged PR names the ID.
  // "every-issue-done": "shipped" only when every chess-tutor board issue naming the ID has
  // Status "Done"; "in-progress" when some do; "not-started" when none do or there are none (#4).
  // "every-building-issue-done" (#43): the same, but an issue counts only for the IDs on its own
  // config.requirements.issueLine line ("Implements: FR-3, NFR-3"); mentions elsewhere are ignored.
  rule?: "every-issue-done" | "every-building-issue-done";
}
