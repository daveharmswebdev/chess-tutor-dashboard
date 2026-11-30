# Client dashboard kit: plan (draft)

Nov 28, 2026 · @Dave · **Status: decisions 1–14 closed (Nov 29); 15 open (which CLIs in v1). Phase 1 slimmed and a first pilot added Nov 29 (section 10)**

> **How to use this file.** Read it top to bottom. Wherever you see a `> Dave:` line, write your answer or reaction right there, or reply in chat. Either way, I fold your answers into the plan, move settled items to the decision log at the bottom, and repeat until we agree. Nothing gets built until the open decisions in section 12 are closed. My replies to your notes are on `> Claude:` lines.

---

## 1. The idea in one paragraph

The COO saw the chess-tutor dashboard and wants other 40AU devs to have one for their own projects. We package what we built into a **kit**. A dev opens their AI CLI (Claude Code, Copilot CLI or Codex), runs a short **interview**, and ends up with a password-protected daily status page for their client, in the 40AU style and with the same sections, kept up to date by a GitHub Action. The kit keeps the rules that make the page trustworthy: **facts only, honest degradation, every claim linked**.

> Dave: agreed

### What we deliver, exactly

**One repo, `daveharmswebdev/client-dashboard`, that is three things at once.** Each one is a different way in, and they share the same files.

| # | Deliverable | What it is | Who it's for | Ships in |
| --- | --- | --- | --- | --- |
| 1 | **The package** (the main deliverable) | An npm-style package installed from the repo at a version tag. It holds the engine, CSS, page templates, `reference/`, blueprints and the commands: `start`, `init`, `doctor`, `glossary`, `pipeline`, `module add`. | Every project's dashboard repo depends on it | v1 |
| 2 | **`AGENTS.md`** (the wizard) | The interview script, written once in plain markdown. Codex and Copilot CLI read `AGENTS.md`, and Claude Code can be pointed at it. | Any AI CLI | v1 |
| 3 | **The AI tooling pack** (decision 14) | Prompts, blueprints, and example agents and skills, written once in a neutral format. `init`'s last step writes them out in the format of whichever AI CLI the project uses: Claude Code, Copilot or Codex. | Whichever CLI the client allows | v1 |

It isn't a Claude marketplace plugin. Most 40AU devs use Claude, but clients often don't allow it: at HCA, for example, the rule is Copilot with OpenAI models and no Anthropic models. The kit has to work just as well there. It isn't *only* an npm package either: something has to run the interview. **The dashboard itself never calls an AI model at all**: snapshots, the pipeline and the page are plain code. Only setup and building the demo or events involve an AI CLI, and that's whichever one the client allows.

**How a dev starts:**

```mermaid
flowchart LR
  A["Empty folder for the<br/>new dashboard repo"] --> B["pnpm dlx github:daveharmswebdev/client-dashboard#v0.1.0 start"]
  B --> C["Writes package.json (depends on the kit)<br/>+ AGENTS.md + .gitignore"]
  C --> D["Dev opens their AI CLI there:<br/>Claude Code, Copilot CLI or Codex"]
  D --> E["The CLI reads AGENTS.md,<br/>runs the interview"]
  E --> F["init writes everything else<br/>(section 3)"]
```

| What runs where | Needs an AI CLI? |
| --- | --- |
| `start`, `init`, `doctor`, `glossary`, `module add` (setup, on the dev's machine) | The interview does; the commands themselves don't. A dev can also fill in `answers.json` by hand and run `init` with no AI at all. |
| `pipeline` (in CI, on a schedule) | No |
| The server (on the host) | No |
| Blueprints (in the app repo, building the demo or events) | Yes, any AI CLI, or a person reading them |

---

## 2. From one dashboard to many

Today one repo does everything for one project. In the kit, the shared parts move into a package, and each project gets a small repo that holds only its own data.

```mermaid
flowchart LR
  subgraph Today["Today: one repo, one project"]
    A["dashboard-chess-tutor<br/>engine + CSS + page<br/>+ chess-tutor config (hardcoded)<br/>+ glossary + snapshots"]
  end

  subgraph Kit["Kit: one package, many thin repos"]
    P["client-dashboard<br/>(versioned package)<br/>engine · CSS · page · wizard"]
    R1["dashboard-chess-tutor<br/>config · glossary · snapshots"]
    R2["dashboard-project-b<br/>config · glossary · snapshots"]
    R3["dashboard-project-c<br/>config · glossary · snapshots"]
    P --> R1
    P --> R2
    P --> R3
  end

  Today -- "abstract in place, then extract" --> Kit
```

**Where the work happens (decided Nov 28): abstract in place, then extract.** Today this repo is a concrete class, with chess-tutor baked in. Phase 1 refactors it, here, into an abstract class (the generic engine) plus one concrete implementation (chess-tutor's config and glossary), while the live client page keeps proving it works. Phase 2 moves the abstract class out to the new `client-dashboard` repo as the package, leaving this repo as the first thin project repo.

```mermaid
flowchart LR
  C["Concrete<br/>dashboard-chess-tutor<br/>(chess-tutor baked in)"] -- "Phase 1: abstract in place" --> AB["Same repo:<br/>generic engine<br/>+ chess-tutor config"]
  AB -- "Phase 2: extract" --> PK["client-dashboard repo:<br/>the package (abstract)"]
  AB -- "Phase 2: what stays" --> TH["dashboard-chess-tutor:<br/>first thin project repo (concrete)"]
  PK --> TH
```

### What goes where

| Lives in the **package** (shared, versioned) | Lives in each **project repo** (one per client project) |
| --- | --- |
| Fetchers (GitHub, Render, health) | `dashboard.config.json`: the interview's answers |
| Snapshot builder | `glossary.json`: requirement ID to client wording |
| Server (basic auth, `/healthz`, history) | `snapshots/`: one JSON per day, the permanent history |
| Page renderers ("HTML to use") | `.github/workflows/`: snapshot (and optionally demo) |
| `tokens.css`, `style.css`, logo ("CSS to use") | `render.yaml`: the hosting blueprint |
| Reference HTML ("HTML to model"): a generic version of the dashboard's HTML | PR template with the `## Client note` section (in the *app's* repo) |
| Wizard: `init`, `doctor`, `glossary` commands + `AGENTS.md` | |
| Snapshot contract (`types.ts`) | |

### Why a package and not a template repo

| | Template repo (fork and go) | **Package + thin repo (recommended)** |
| --- | --- | --- |
| Day-one setup | Simplest | One extra step (`init`) |
| Getting a bug fix | Each team re-copies by hand; copies drift | Bump the package version |
| Customizing | Edit anything | Config, optional modules, CSS overrides |
| What a dev has to read | The whole codebase | One config file and a glossary |
| Risk of breaking the rules (P-1, P-4) | High: every fork can change the engine | Low: the engine is shared and tested once |

> Dave: I will god with the recommendation

---

## 3. What a dev experiences

```mermaid
sequenceDiagram
  actor Dev
  participant CLI as AI CLI<br/>(Claude Code / Copilot / Codex)
  participant Kit as Kit commands<br/>(init · doctor · glossary)
  participant GH as GitHub
  participant Host as Hosting<br/>(Render, Railway, AWS, GCP, Azure…)

  Dev->>CLI: "Set up a client dashboard"
  CLI->>CLI: Reads AGENTS.md (the interview script)
  CLI->>Dev: Asks the interview questions
  Dev-->>CLI: Answers
  CLI->>Kit: init --answers answers.json
  Kit->>Kit: Writes config, workflows, the hosting recipe, starter glossary
  Kit-->>Dev: Prints: secrets to set, hosting steps
  Dev->>GH: Adds Actions secrets (by hand)
  Dev->>Host: Creates the service, sets the password (by hand)
  CLI->>Kit: doctor
  Kit->>GH: Can the token read the repo? The board? The columns?
  Kit->>Host: Is the deploy-status API reachable? (if configured)
  Kit-->>Dev: Green checklist, or plain-words fixes
  CLI->>Kit: snapshot (first run)
  Kit-->>Dev: Preview on localhost
  Kit->>Dev: Last step: "Which AI CLI does this project use?"<br/>(Claude Code · Copilot · Codex · none)
  Dev-->>Kit: e.g. Copilot
  Kit-->>Dev: Writes the AI tooling pack in Copilot's format,<br/>after showing the files and asking
```

**Design choice:** the AI asks the questions, but a **deterministic script writes every file**. Whichever CLI or model runs the interview, the same answers give the same files. The AI never writes code or client wording into the project; it only collects answers.

> Dave: Excellent, if its a predictable workflow lets be deterministic.

---

## 4. The interview

| # | Question | Example answer | Required? | Feeds |
| --- | --- | --- | --- | --- |
| 1 | What's the project called, and what does the client call it? | "Chess Tutor" | Yes | Page title, headings |
| 2 | Where is the code hosted? | GitHub (GitLab, Bitbucket: "coming soon") | Yes | `codeHost.provider` |
| 3 | Which repo? | `daveharmswebdev/chess-tutor` | Yes | `codeHost.repo` |
| 4 | Where is work tracked? | GitHub Projects board #5 | Yes | `workTracker` |
| 5 | Which board columns mean *Needs you*, *In progress*, *In review*, *Up next*, *Done*? | "Needs you", "In Progress", … | Yes | Work split (D-4), progress (D-3) |
| 6 | What's the live app's URL? Is there a health endpoint? | `https://…/api/health` | Optional | Status strip (D-1) |
| 7 | Where is the **app** deployed? | Render · Railway · AWS · GCP · Azure · other/none (only Render is read in v1; others show "deploy status not connected") | Optional | Version live (D-1), `deployHost` |
| 7b | Where will the **dashboard page** run? | A container host (Railway, Cloud Run, App Runner, Azure Container Apps…) · Render | Yes | Which hosting recipe `init` writes (section 5) |
| 8 | Timezone and refresh times? | America/Chicago, 07:00 and 17:00 | Defaulted | Snapshot schedule (O-1) |
| 9 | How should requirements reach the page? | Pathway A, B or C (section 7) | Yes | Progress vs plan (D-3) |
| 10 | Add the client-note PR template and check to the app repo? | Yes | Defaulted yes | Daily digest (D-2) |
| 11 | Turn on optional sections? | Demo: no · App events: no | Defaulted no | Modules (section 6) |
| 12 | **Last:** which AI CLI does this project use? (The client may decide: e.g. Copilot with OpenAI models only.) | Claude Code · Copilot · Codex · none | Defaulted none | The AI tooling pack (below) |

At the end, the wizard prints a checklist of what only a human can do: create the tokens, set the secrets, create the hosting service.

### The last step of `init`: the AI tooling pack (decisions 5 and 14)

Most 40AU devs use Claude, but a client may not allow it. At HCA, for example, the rule is Copilot with OpenAI models. So the kit doesn't ship a Claude plugin. It ships **prompts, blueprints, and example agents and skills, written once in a neutral format**, and the last step of `init` writes them out for the CLI the project is allowed to use.

```mermaid
flowchart LR
  subgraph Kit["In the kit: written once, neutral format (ai/)"]
    AG["Example agents<br/>(role · files it owns · rules)"]
    SK["Example skills<br/>(steps · commands it runs · done when)"]
    BP["Blueprints and prompts<br/>(demo · events · glossary · client note)"]
  end
  Kit --> EM["ai install --cli &lt;cli&gt;<br/>(deterministic: same pack + same CLI = same files)"]
  EM --> CC["Claude Code<br/>.claude/agents · .claude/skills"]
  EM --> CP["Copilot<br/>.github/ agents · prompts · instructions"]
  EM --> CX["Codex<br/>AGENTS.md · skills"]
```

| What's in the pack | Example | Written into |
| --- | --- | --- |
| **Glossary skill** | List requirement IDs missing client wording, draft labels marked `"draft": true`, open the PR (decision 2) | The dashboard repo |
| **Doctor skill** | Run `doctor`, explain each failure, and fix what can be fixed locally | The dashboard repo |
| **Client-note skill** | At PR time, draft the `## Client note` for the PR in plain words; approved by merging | The **app** repo |
| **Demo builder** (agent + skill) | Work through `blueprints/demo.md` until `doctor demo` passes (decision 11) | The **app** repo |
| **Events builder** (agent + skill) | Work through `blueprints/events.md` until `doctor events` passes | The **app** repo |
| **Hub-and-spoke example** (optional) | A coordinator, two implementation agents and a read-only reviewer, with brief and return templates: a small version of how this dashboard was built (decision 5) | Either repo, if the dev wants it |

**Rules for the pack:**

| Rule | Why |
| --- | --- |
| No model names, and no step that only works with Claude | It has to work with Copilot on OpenAI models just as well |
| Every skill ends in a command that checks the result (`doctor`, tests, CI) | The check is the same whichever model did the work |
| The facts-only rules (P-1) are enforced in **CI**, not in CLI hooks | Only Claude Code has hooks. CI applies to every CLI: for example the glossary check fails a PR that adds a label without approval. |
| The files are examples the team owns afterwards | They're written into the repo, and the team edits them freely; `ai install` never overwrites without showing a diff and asking |
| The `newcomer` rehearsal (section 11) runs under **each** supported CLI and at least one non-Anthropic model before the pilot | Otherwise "works with Copilot" is a guess |


> Dave: Sounds good.  But I don't want this package to be strongly coupled to Render.  What if the engineer is using Railyway or AWS or GCP or Azure.

> Claude: Agreed. Render does two separate jobs today, and both need to come apart from the engine. Question 7 is now split into 7 and 7b, and section 5 has a new part, "Not coupled to Render", that explains how.

---

## 5. Architecture: no lock-in to one vendor

> **Sequencing (Nov 29):** this section is the target design. The three interfaces, the `repo` snapshot source, the container recipe and the `pipeline` command are **not** built in phase 1. They wait until the first pilot (phase 1b) has shown what actually varies between projects (section 10).

The key move is to **separate the code host from the work tracker**. They're different things, and they don't always come from the same vendor. Bitbucket teams usually track work in Jira, and GitLab has its own boards.

```mermaid
flowchart TB
  subgraph Sources["Sources (adapters)"]
    direction TB
    subgraph CH["CodeHost interface"]
      GHc["GitHub ✅ v1"]
      GLc["GitLab ⏳ later"]
      BBc["Bitbucket ⏳ later"]
    end
    subgraph WT["WorkTracker interface"]
      GHp["GitHub Projects ✅ v1"]
      GLb["GitLab boards ⏳ later"]
      JR["Jira ⏳ later"]
    end
    subgraph DP["DeployHost interface"]
      RN["Render ✅ v1"]
      OT["Railway · AWS · GCP · Azure ⏳ later"]
    end
    HL["Health endpoint ✅ v1"]
  end

  CFG["dashboard.config.json"] --> B
  GL["glossary.json"] --> B
  CH --> B["Snapshot builder"]
  WT --> B
  DP --> B
  HL --> B
  B --> S["snapshots/YYYY-MM-DD.json<br/>(contract: types.ts)"]
  S --> SV["Server + page renderers"]
  SV --> PG["Client's page<br/>(basic auth)"]
```

### What each interface provides

| Interface | Methods (sketch) | Feeds | v1 adapter |
| --- | --- | --- | --- |
| `CodeHost` | `mergedPullRequests(since)` (title, body, merged time, link), `latestCi(branch)`, `fileAt(path, commit)` | Digest (D-2), status strip CI (D-1), glossary mirror | GitHub REST |
| `WorkTracker` | `items()` (number, title, status, priority, labels, link) | Work split (D-4), progress (D-3) | GitHub Projects v2 GraphQL |
| `DeployHost` | `latestDeploy()` (status, commit, finished time) | Status strip (D-1) | Render API |
| Health (built in) | `GET <healthUrl>` | Status strip (D-1) | — |

If the config names an adapter that doesn't exist yet, `init` and `doctor` stop with a plain-words reason ("GitLab isn't supported yet"). There is no half-working page.

Deploy status is optional. A project whose host has no adapter yet gets a status strip that says "Deploy status not connected" (P-2) and still shows health, tests and everything else.

### Not coupled to Render

Today Render does **two different jobs**, and they need to come apart from the engine in different ways.

| Job | What it is today | Coupling found in the code | In the kit |
| --- | --- | --- | --- |
| **1. Where the client's app runs** (a data source) | `src/fetch/status.ts` calls Render's API for the live commit | Render API, `RENDER_API_KEY`, `RENDER_SERVICE_NAME` default `"chess-tutor"` | Just one `DeployHost` adapter. Railway, AWS, GCP and Azure adapters slot in later; none is needed for the page to work. |
| **2. Where the dashboard page runs** (hosting) | A Render web service from `render.yaml` | `render.yaml`; `startupRefusal` checks `env.RENDER`; the footer names Render; **new data reaches the page only because Render redeploys on every snapshot commit** | A plain Node server that runs anywhere, plus **hosting recipes** (below). |

The last coupling in job 2 is the important one. On another host, nothing redeploys when a snapshot is committed, so the page would go stale. The fix is to change **how the server gets snapshots**:

```mermaid
flowchart LR
  subgraph Today["Today (Render only)"]
    A1["Action commits snapshot"] --> A2["Render sees the commit<br/>and redeploys"] --> A3["Server reads snapshots<br/>from its own disk"]
  end
  subgraph Kit["Kit (any host)"]
    B1["Action commits snapshot"] --> B2["Server reads the newest snapshot<br/>from the repo (code-host API, cached a few minutes)"]
    B1 -. "optional: hosts that redeploy on push<br/>can keep reading from disk" .-> B3["Server reads from disk"]
  end
```

| Snapshot source (`snapshotSource` in config) | Works on | Needs |
| --- | --- | --- |
| `repo` (default) | Any host | A read-only token on the server for the dashboard repo (it's private by default, section 9) |
| `disk` | Hosts that redeploy on push (Render, Railway, Azure App Service with GitHub deploy) | Nothing extra. This is how it works today. |

**The slot clock.** The server also starts the morning and evening snapshot runs on time (`src/dispatch.ts`), because GitHub's own schedule runs late. That only works on a host that stays awake. On a host that sleeps when idle (Cloud Run scaled to zero, free tiers), the kit falls back to GitHub's schedule, and the page's existing "last updated" warning covers late runs (P-2, P-7). The interview asks about this.

**Hosting recipes.** `init` writes one recipe for the host the dev picked. The engine doesn't know which one it got.

| Recipe | v1? | What `init` writes |
| --- | --- | --- |
| **Container** (a `Dockerfile`) | ✅ | Runs on Railway, Cloud Run, AWS App Runner, Azure Container Apps, Fly and others. Printed steps for the chosen one. |
| **Render** | ✅ | `render.yaml`, as today |
| Host-specific (Railway config, Cloud Run YAML, Azure Bicep…) | ⏳ later | Only if the container recipe plus printed steps turns out not to be enough |

### Not coupled to GitHub Actions either (decision 10)

40AU is probably moving to GitLab, so the pipeline that builds snapshots can't live in GitHub Actions YAML. All of its logic is one command in the package. Each CI system gets a thin wrapper that runs it on a schedule and on a merge ping.

```mermaid
flowchart LR
  subgraph CI["CI wrappers (~30 lines each)"]
    GA["GitHub Actions ✅ v1"]
    GC["GitLab CI ⏳ with the GitLab adapter"]
  end
  GA --> P["client-dashboard pipeline<br/>1. Is a slot due? (or a merge / manual run)<br/>2. Mirror the glossary (pathway A)<br/>3. Build the snapshot<br/>4. Commit it, retrying if main moved"]
  GC --> P
  P --> S["snapshots/YYYY-MM-DD.json"]
```

| Today, in `snapshot.yml` | In the kit |
| --- | --- |
| Slot decision written in bash inside the YAML | `pipeline` decides; tested like any other code |
| Glossary mirror in a separate job | A step of `pipeline` (pathway A only) |
| `commit-snapshot.sh` retry loop | A step of `pipeline`, using plain git, which works the same on GitHub and GitLab |
| Secrets passed as env vars | Same; each wrapper maps its CI's secrets to the same env names |

### A sketch of the config

```json
{
  "schemaVersion": 1,
  "project": { "name": "Chess Tutor", "appUrl": "https://chess-tutor-hyb9.onrender.com" },
  "codeHost": { "provider": "github", "repo": "daveharmswebdev/chess-tutor" },
  "workTracker": {
    "provider": "github-projects", "owner": "daveharmswebdev", "number": 5,
    "columns": { "needsYou": "Needs you", "inProgress": "In Progress", "inReview": "In Review",
                 "upNext": "Todo", "done": "Done" }
  },
  "deployHost": { "provider": "render", "serviceId": "srv-xxxx" },
  "hosting": { "recipe": "render", "snapshotSource": "disk", "slotClock": true },
  "health": { "url": "https://chess-tutor-hyb9.onrender.com/api/health" },
  "schedule": { "timezone": "America/Chicago", "slots": ["07:00", "17:00"] },
  "requirements": { "pathway": "mirror", "source": "docs/glossary.json", "idPattern": "FR-\\d+" },
  "clientNote": { "heading": "## Client note" },
  "modules": { "demo": false, "appEvents": false, "usage": false }
}
```

> Dave: Looks good

---

## 6. Sections: core and optional

```mermaid
flowchart LR
  subgraph Core["Core: every dashboard gets these"]
    D1["01 Status strip<br/>D-1"]
    D2["02 Daily digest<br/>D-2"]
    D4["03 Work split<br/>D-4"]
    D3["04 Progress vs plan<br/>D-3"]
    D5["History<br/>D-5"]
  end
  subgraph Opt["Optional modules: off unless configured"]
    D6["Demo video<br/>D-6"]
    D8["What the app did<br/>D-8"]
    D7["Usage and health<br/>D-7"]
  end
```

| Section | What the client sees | Needs from the project | In the kit |
| --- | --- | --- | --- |
| Status strip (D-1) | App link, up or down, version live, tests, last updated | Health URL; a deploy-status adapter for the app's host (optional) | **Core** |
| Daily digest (D-2) | What shipped, in the PR's client note word for word; slow-day message | PRs with a `## Client note` section | **Core** |
| Work split (D-4) | Needs a decision from you / we're handling it | Board columns mapped in config | **Core** |
| Progress vs plan (D-3) | Planned features: shipped, in progress, not started | A glossary + issues that name requirement IDs | **Core** |
| History (D-5) | Any earlier day, clearly marked as not today | Nothing (snapshots in git) | **Core** |
| Demo video (D-6) | End-of-day recording of the live app | The project writes its own demo script that meets the kit's **demo contract**; video storage | **Optional** |
| What the app did (D-8) | The day's notable events in client wording | The app serves `/ops/events` per the kit's **events contract** | **Optional** |
| Usage and health (D-7) | Usage counts, latency, errors, spend | The app serves `/ops/daily-stats` | **Optional (not built yet anywhere)** |

**Why demo and events are optional:** in chess-tutor they depend on things only that app has (a Playwright game against a bot, an events endpoint). The kit can't write those for another project. What it *can* do is publish the contract ("report outcome, failed step and video URL") and render whatever meets it.

### How the kit helps build the demo and events

Both modules have **two halves**. The kit can own one half as code. The other half lives in the app and only the app's team can build it, so the kit gives them a **contract**, a **blueprint** and a **setup issue** instead.

```mermaid
flowchart LR
  subgraph App["App repo (the team builds it)"]
    DS["Demo script<br/>(e.g. Playwright scenario)"]
    EV["GET /ops/events<br/>endpoint"]
  end
  subgraph Kit["Kit package (code, same for everyone)"]
    DR["Demo runner<br/>schedule · wait for live version · run · store video · read result"]
    EF["Events reader<br/>day window · drop demo events · glossary wording · degrade"]
    PG["Page sections<br/>D-6 · D-8"]
  end
  DS -- "demo contract" --> DR
  EV -- "events contract" --> EF
  DR --> PG
  EF --> PG
```

| | Demo (D-6) | Events (D-8) |
| --- | --- | --- |
| **Kit owns (code)** | Planned time and the late flag; waiting until the live app reports the newest commit; checking out the app at that commit; running the demo command; converting and storing the video; reading the failure step; the demo card | Reading one UTC day at a time; keeping the local day's events; dropping demo events; wording from the glossary's `events` section; counting unworded events; the plain-words failure reasons; the section |
| **App owns** | The scenario itself (what to click, what to show); a demo account; fixed captions; marking its own sessions as demo | Recording events as the app runs; serving them; the access token; leaving out user content; marking demo events |

### Prompt or issue? Both, plus a check (decision 11)

| Layer | What it is | Deterministic? | What it's for |
| --- | --- | --- | --- |
| **1. Contract** | A JSON Schema plus written rules (below), shipped in the kit | ✅ | The definition of "done". `doctor demo` and `doctor events` test the app against it. |
| **2. Blueprint** | A prompt file any AI CLI can follow **in the app repo**: `blueprints/demo.md`, `blueprints/events.md`. It gives the goal, the contract, the steps, the guardrails, a worked example (chess-tutor's demo and events, made generic) and "done when `doctor` passes". | The file is; what the AI builds from it isn't, which is why layer 1 exists | The how |
| **3. Setup issue** | Opened in the **app repo** when a module is turned on, by the kit with the dev's own `gh` login after showing it and asking (decision 12). The body is a fixed template: a task checklist where each task links its blueprint section, and the last task is "`doctor demo` passes". | ✅ (fixed template) | The handoff and the tracking. The work often belongs to another repo or team, and an issue is where that work already gets picked up. |

None of the three is trusted alone. The issue says what to do, the blueprint says how, and the contract check says whether it's done. **The page section only turns on when the check passes**, so a half-built demo never reaches the client (K-5).

```mermaid
stateDiagram-v2
  [*] --> Off
  Off --> Requested: dev turns the module on<br/>(interview Q11 or module add demo)
  Requested --> Building: setup issue opened in the app repo<br/>(blueprint linked)
  Building --> Building: team or AI CLI works the tasks
  Building --> On: doctor demo passes against the live app
  On --> Failing: a daily run fails
  Failing --> On: next run passes
  note right of Requested: Page shows nothing yet
  note right of Failing: Page says "Today's demo failed"<br/>and the step (P-7)
```

### The demo contract

| Part | Contract (taken from how chess-tutor's demo works today) |
| --- | --- |
| How it's run | One command in the app repo, named in config (`modules.demo.command`, e.g. `pnpm demo`), run at the live commit. Lives next to the app's end-to-end tests, so a renamed selector breaks it in the same PR. |
| Inputs | `DEMO_BASE_URL` (the live app) and `DEMO_TOKEN` (marks the run's sessions as demo) |
| Outputs | A video at a configured path (`.webm` or `.mp4`); exit code 0 for success, anything else for failure; on failure, one line `demo stopped at <step>: <reason>`. The kit prints `<step>` word for word. |
| Length | 60–90 seconds |
| Shape | Open the app → do the main thing a user does → show the product's key moment → end on a caption with something the script **measured** (e.g. "Tutor caught the mistake in 3.2 s") |
| Safety | Runs against production with a demo account; never touches real users' data; a capped number of runs per day so the cost stays small |
| Client-facing words | Captions are fixed text in the script. They follow draft and approve (decision 2): written once, approved by merging. |

### The events contract

| Part | Contract (taken from chess-tutor's `/ops/events` today) |
| --- | --- |
| Endpoint | `GET /ops/events?date=YYYY-MM-DD` (one UTC day), `Authorization: Bearer <token>` |
| Response | `{ "version": 1, "events": [ { "at": ISO time, "code": string, "demo": boolean, ...values } ] }` |
| Errors the kit understands | 404 = feed switched off; 401 = token not accepted; 400 for a day that hasn't started yet. Each becomes a plain-words reason on the page (P-2). |
| What may be in an event | Times, codes, numbers and commit hashes. **Never user content**: no messages, names or logs. |
| Demo events | Marked `"demo": true`; the kit leaves them out |
| Client wording | Every code needs a label in the glossary's `events` section (draft and approve). A code with no label is counted, never shown raw (P-7). |
| **Generalizing needed** | Today the kit knows two codes' extra fields by name (`tutor.reply` → `latencyMs`, `deploy.live` → `commit`). In the kit, an event carries `values: { name: number }`, and the glossary entry says which value to show and its unit. That way no app's codes are written into the engine (K-1). **Decided (decision 13).** |

Generic values, as decided:

```json
// Event from the app (events feed version 2)
{ "at": "2026-11-29T15:04:00Z", "code": "order.placed", "demo": false,
  "values": { "totalCents": 4200 } }

// Its glossary entry (draft and approve)
{ "code": "order.placed", "label": "A customer placed an order",
  "show": { "value": "totalCents", "unit": "cents" } }
```

| Moving chess-tutor over | How |
| --- | --- |
| The events feed | `values` arrives as **feed version 2**. The kit keeps reading chess-tutor's version 1 (`latencyMs`, `commit` as named fields) and maps them into `values`, so phase 1 parity holds (K-2) and chess-tutor can move to version 2 whenever it likes. |
| The commit link on a deploy event | Stays one optional built-in field (`commit`), because every app has deploys and the link is a source (P-4) |
| Old snapshots | `AppEvent.latencyMs` stays readable; `values` is a new optional field in the snapshot contract (O-4) |

### The demo and events depend on each other

The demo runs against production, so it creates real sessions and events. Both blueprints say so, and `doctor` checks it: **every event the demo causes must arrive marked `"demo": true`**. `doctor events` runs right after `doctor demo` and fails if any of the demo's own events came back unmarked. Without this, the client would see the dashboard's own rehearsal reported as app activity.

> Dave:

---

## 7. Requirements and the glossary

The glossary is how technical requirement IDs become client words: `FR-25` becomes "Tutor notes saved with each move". **The engine only ever reads `glossary.json`.** The three pathways are just three ways of producing that file.

```mermaid
flowchart LR
  subgraph A["A · Mirror"]
    A1["glossary.json in the<br/>app repo"] --> A2["Copied on every merge<br/>(source commit recorded)"]
  end
  subgraph B["B · Sync from a requirements doc"]
    B1["requirements.md<br/>(table or headings)"] --> B2["Parser extracts IDs + text"] --> B3["Diff: added / removed / changed"] --> B4["Human writes or confirms<br/>client wording"]
  end
  subgraph C["C · Authored on request"]
    C1["dev runs: glossary"] --> C2["Lists IDs with no wording<br/>or changed upstream"] --> C3["Human writes each label"]
  end
  A2 --> G["glossary.json<br/>(project repo)"]
  B4 --> PR["Pull request"]
  C3 --> PR
  PR -- "merged = approved" --> G
  G --> E["Engine: Progress vs plan"]
```

| | A · Mirror | B · Sync from a requirements doc | C · Authored on request |
| --- | --- | --- | --- |
| Best for | Projects that already keep a glossary next to the code (like chess-tutor) | Projects with a requirements doc but no glossary | Projects with neither, or teams that want full control |
| Who writes the client wording | The app team, in their repo | The dev, prompted by the diff | The dev |
| What's automatic | Copying on each merge | Finding new, removed and changed IDs | Listing gaps |
| How it stays in sync | Every merge | Dev re-runs `glossary sync` | Dev re-runs `glossary` |
| How approval works | Merge in the app repo | PR in the dashboard repo | PR in the dashboard repo |
| Risk | None new | Requirement text is technical; using it word for word may read badly to a client | Gaps if nobody re-runs it |

### Decided: the AI may *draft* wording, a person approves it (decision 2)

This is the one place the plan touches the facts-only rule (P-1).

| Option | How it works | Fits P-1? |
| --- | --- | --- |
| **Strict** | Every label is typed by a person. The AI only lists the gaps. | Fully |
| **Draft and approve (my lean)** | The AI suggests wording, each entry marked `"draft": true`; the page **doesn't show** a draft until a person edits or approves it and the PR merges. | Yes, the same way PR client notes are already AI-drafted and approved by merging |
| **Free** | The AI writes labels directly. | No: rejected |

> Dave:

---

## 8. The look: CSS, HTML to use, HTML to model

All of these come from the FortyAU design system already in `DESIGN.md`.

| Asset | What it is | Who uses it | Can a project change it? |
| --- | --- | --- | --- |
| `tokens.css` | Colors, type, spacing, shared components (`.card`, `.tag`, `.section-label`, buttons, grain) | Everything | No: it's the brand |
| `style.css` | Dashboard layout (strip, panels, rows, progress bars) | The page | Override with a small `custom.css` |
| **HTML to use**: page renderers | Template-string functions, one per section, that turn a snapshot into HTML | The server | No: shared engine; new needs go upstream |
| **HTML to model**: `reference/` | A **generic version of the HTML this dashboard uses**: the same markup, rendered by the real page templates, filled with sample data for a made-up project instead of chess-tutor's | AI CLIs and devs, as the model to follow when they create or change anything the client sees | It's a reference, not shipped to clients |
| `logo.svg` | The 40AU lockup | Page header | Optional "prepared for <client>" line beside it |

### HTML to model (decision 7, clarified)

The kit ships a **generic version of the HTML this dashboard uses** as its model files. It's the same markup, classes and structure the chess-tutor page serves, but about a made-up sample project ("Sample App"), with no chess-tutor names or data. An AI CLI working on a dashboard gets pointed at these files ("model new HTML on these"), so its output looks and behaves like the page the COO saw.

| Question | Answer |
| --- | --- |
| Where do the files come from? | A script renders **generic sample snapshots** with the **real page templates** and saves the HTML to `reference/`. The HTML is exactly what the engine produces; only the data is sample data, and the page says so. |
| Which pages? | A normal day, a slow day, the demo card (played and failed), an old day from history, and the degraded states (app down, deploy status unreachable, board unreadable, no glossary). |
| Where does the sample data come from? | Sample snapshots in the kit (`reference/samples/*.json`), written once by hand in the snapshot contract's shape. They double as test fixtures. |
| How do they stay current? | The same script regenerates the HTML on every release, and CI fails if the committed files differ from what the templates produce now. The model can't drift from the real page. |
| Who reads them? | `AGENTS.md` tells any AI CLI (Claude Code, Copilot CLI, Codex): before you write or change client-facing HTML, read `reference/` and match its structure, classes and wording patterns. `reference/README.md` lists what each file shows. |
| When does an AI model from them? | When a team adds a custom section, customizes the page, or works on the kit itself (`page-agent`). **Not during setup:** `init` writes files from templates, so setup stays deterministic (section 3, K-3). |

```mermaid
flowchart LR
  S["Generic sample snapshots<br/>(made-up 'Sample App')"] --> R["The real page templates<br/>(same HTML as this dashboard)"]
  R --> F["reference/*.html<br/>(regenerated every release,<br/>checked in CI)"]
  F --> A["AGENTS.md:<br/>&quot;model client-facing HTML on reference/&quot;"]
  A --> C1["Claude Code"]
  A --> C2["Copilot CLI"]
  A --> C3["Codex"]
```

> Dave: is this what you meant by "HTML to model"?

> Claude: Clarified in decision 7: a generic version of this dashboard's HTML becomes the model files (see "HTML to model" just above).

---

## 9. What changes for a real client (not the POC)

The chess-tutor POC made choices that are fine for a demo and not fine for a paying client.

| Topic | POC (today) | Kit default | Why |
| --- | --- | --- | --- |
| Repo visibility | Public | **Private** | Snapshots and videos in a public repo can be read without the password |
| Demo video storage | GitHub Release assets | Object storage (e.g. Cloudflare R2), served through the password-protected server | Release assets on a private repo can't be played from the page |
| Access | One shared password | One shared password per client | Per-user logins stay out of scope for v1 |
| Tokens | One personal token | One fine-grained token per dashboard, read-only, scoped to one repo + board | Limits damage if leaked |
| Dispatch token on the host | `GH_DISPATCH_TOKEN` (Actions read/write on the dashboard repo) lives on the Render service so the slot clock can start runs on time (`render.yaml`). This contradicts P-6's "the service holds only the password". | Keep it, scoped to the dashboard repo only, and correct P-6 to say so | The slot clock needs it; the rule should say what's true |
| Deploy-status key | Render key with full account access, in CI | The narrowest read-only key the app's host offers, in CI only. Render has no scoped keys, so for Render this is documented as a known risk. | Limits damage if leaked |
| Dashboard hosting | Render web service | Any container host, or Render (section 5) | Not every 40AU team uses Render |

> Dave:

---

## 10. Phases

Abstract in place, then extract (decided Nov 28). **Revised Nov 29:** phase 1 is slimmed to config only, and a first pilot on a second project (`my-team-is-better`) comes straight after it, before anything is packaged. Phases 1 and 1b happen in this repo and a copy of it; from phase 2 on, the engine lives in the new `client-dashboard` repo.

```mermaid
flowchart LR
  subgraph Here["dashboard-chess-tutor"]
    P1["Phase 1<br/>Config only (slim)<br/>~1 week"]
  end
  subgraph New["client-dashboard repo"]
    P2["Phase 2<br/>Extract the package<br/>~2 days"] --> P3["Phase 3<br/>Wizard<br/>~3 days"]
  end
  P1 --> P1b["Phase 1b<br/>First pilot: my-team-is-better<br/>(a copy of this repo + its own config)<br/>~2 days"]
  P1b --> P2
  P3 --> P4["Phase 4<br/>Pilot with a 40AU dev<br/>~1 week, elapsed"]
  P4 --> P5["Later<br/>Interfaces + GitLab · repo snapshot source<br/>pipeline command · container recipe<br/>Jira · Bitbucket · other hosts · R2 video"]
```

| Phase | Repo | What gets done | Done when | Chess-tutor dashboard during it |
| --- | --- | --- | --- | --- |
| **1. Config only (slim)** | This repo | Move every chess-tutor hardcode into `dashboard.config.json`, read by the existing fetchers, page and server. Make demo and events optional modules (flags). Make Progress vs plan (D-3) optional, for a project with no glossary or requirement IDs. Reword page text that names chess-tutor or its issues. **Not in this phase:** the `CodeHost`, `WorkTracker` and `DeployHost` interfaces, the `repo` snapshot source, the container recipe, host-neutral startup and the `pipeline` command (all moved to Later). Render stays the deploy host and the page host. | The coupling scan finds no chess-tutor name and no `daveharmswebdev` outside the config; every committed snapshot renders the same HTML as before; the live page looks exactly the same; a config for `my-team-is-better` (below) passes validation and builds a snapshot locally | Keeps running: it's the proof nothing broke |
| **1b. First pilot: `my-team-is-better`** | A copy of this repo (`dashboard-my-team-is-better`) | Copy this repo, swap in `my-team-is-better`'s config, start with no glossary and empty `snapshots/`, deploy a second Render service. Fix in **this** repo whatever the second project breaks, then copy again. | A second live dashboard exists; the two repos differ only in config, glossary, snapshots and service name (a diff of everything else is empty); the list of what broke is written down and feeds phases 2 and 3 | Unaffected |
| **2. Extract the package** | `client-dashboard` repo | Move the engine, CSS, renderers and contract into `client-dashboard` (installed from `daveharmswebdev/client-dashboard` at a version tag), with their history. Write the generic sample snapshots and generate `reference/` from them, with a CI check that it matches the renderers. This repo deletes its `src/` and depends on the package. | This repo has no `src/`; the live page is built from the package and looks the same | Same page, now built from the package: the first thin project repo |
| **3. Wizard** | `client-dashboard` repo | `AGENTS.md` interview, `init`, `doctor`, `glossary` (pathways A, B and C), PR template installer, the AI tooling pack (`ai/`) and `ai install` for the v1 CLIs (decision 15) | A dev can go from nothing to a local preview without asking us | Unaffected |
| **4. Pilot with a 40AU dev** | — | A 40AU dev who didn't build this sets up a dashboard for a different project | They finish setup; we fix whatever confused them | Unaffected |
| **Later** | `client-dashboard` repo | **Moved from phase 1 (Nov 29):** the three interfaces (cut when the GitLab adapter is written, so they're shaped by two implementations), the `repo` snapshot source, the container recipe and host-neutral startup, the `pipeline` command. Then GitLab first (code host, boards and a GitLab CI wrapper), then Bitbucket with Jira, deploy-status adapters for Railway, AWS, GCP and Azure, host-specific recipes, R2 video storage, usage module; Codex support in `ai install` (decision 15) | On demand | — |

Estimates are rough, not commitments. The POC was planned at 5–7 days and took about two weeks, so read these the same way.

### What the first pilot needs phase 1 to cover

`my-team-is-better` is Dave's own project: same hub-and-spoke process, GitHub repo on `main`, user-owned Projects board, deployed on Render. Checked Nov 29:

| The dashboard assumes today | `my-team-is-better` has | So phase 1 makes configurable |
| --- | --- | --- |
| Board 5, repo `daveharmswebdev/chess-tutor` | Board 4, repo `daveharmswebdev/my-team-is-better` | Repo, board owner and number |
| Column "Needs you" | "Needs founder" | Column names |
| Column "In Review" | No such column (Needs founder · Todo · In Progress · Done) | A column that may be absent |
| Label `from-you` | `founder` | The from-the-client label |
| Health at `/api/health`, reporting a commit | `/health`, no commit | The health URL; a health answer without a commit |
| One Render service named `chess-tutor` | Two: `my-team-is-better-api` and `my-team-is-better-web` | Which service is "the app" for version live |
| Requirement IDs (`FR-n`) and a glossary | Neither | Progress vs plan off; the ID pattern |
| `## Client note` on PRs | None; its PR template is a verification record | Nothing in the engine: the digest prints PR titles, marked as titles. The tag's hover text names chess-tutor #61 today and has to go generic. |
| Page title, headings, "being built in #59 / #60" cards, footer links | — | Project name; the not-built-yet cards; the dashboard repo's address |

Same already, so **not** tested by this pilot: Priority P0–P3 and Kind (Epic) fields, a workflow named `CI`, base branch `main`, a user-owned board, Render, a public repo, and Dave doing the setup. An org-owned board, a private repo, another dev's conventions and the client's permission are first tested in phase 4.

**Settled for 1b (Nov 30):** no `## Client note` in `my-team-is-better`; its digest shows PR titles, marked as titles (section 13).

### From the critique: parked, with the phase it must be settled before

`kit-plan-critique.md` (Nov 29) raised these. They don't block phase 1, so they're parked rather than designed now.

| Point | Settle before | What's needed |
| --- | --- | --- |
| Packaging: TypeScript installed from a git tag, with a `bin` for `pnpm dlx`. Node won't strip types under `node_modules`. | Phase 2 | A spike: a build step, or tsx everywhere |
| Actions minutes: in a private repo, the two workflows' 72 daily ticks bill about 2,200–4,400 minutes a month per dashboard | Phase 2 | Check billing and 40AU's plan; fewer ticks, or a cheaper way to decide |
| The merge ping: a workflow and a token with Contents write on the dashboard repo, stored in the app repo | Phase 3 | An interview question and a checklist line; pathway A depends on it |
| Upgrades: the kit's CI can't see private project snapshots, so it can't prove old ones still render (O-4) | Phase 3 | A local "render all my snapshots" check that runs before upgrading |
| Org-owned boards: `fetchBoard` queries `user(login:)` only | Phase 4 | An org query. Every 40AU project's board would be org-owned. |
| Client permission: issue titles, PR text and commits leave the client's repo | Phase 4 | Who at 40AU or the client signs off |
| Ownership: who fixes a wrong page at 7am, who upgrades N thin repos, who holds the kit when Dave is on a client | Phase 4 | Named owners |
| Decision 15, and the critique's case for a plain interactive `init` with no AI tooling pack | Phase 3 | Decide with what phase 1b taught us |
| Also: hosting cost and who pays, password rotation and client offboarding, projects with several repos, uptime monitoring (O-3) | Phase 4 | — |

> Dave:

---

## 11. Agents and skills for building the kit

This repo's current tooling was built to **run one dashboard day to day**. `/cycle`, `/orient` and `/triage` work chess-tutor's board 6, check the snapshot pipeline and pick up READY issues. Building the kit is a different kind of work: a planned refactor with clear "done when" checks, then new code (package, wizard). So it gets its own set.

### What we keep, change, retire and add

| Today | For the kit | Why |
| --- | --- | --- |
| `/delegate`, `spoke-protocol`, hooks, brief and return schemas | **Keep** | Worktrees, schema-checked briefs and verified returns work for any task. One change: briefs can cite the kit's own requirement IDs (K-1…, below), not only P/D/O. |
| `reviewer` | **Keep, extend** | Adds the kit's failure modes: vendor or project names leaking into the engine, a change in what the client sees, an interface that only fits GitHub. |
| `researcher` | **Keep, extend** | Now also covers the APIs we're leaving room for (GitLab, Bitbucket, Jira, Railway, AWS, GCP, Azure) and how Copilot CLI and Codex read `AGENTS.md`. That way the interfaces get designed to fit adapters we haven't built yet. |
| `page-agent` | **Keep, retarget** | Same files; the job becomes config-driven text, a host-neutral server and, in phase 2, the script that generates `reference/` from generic sample snapshots. |
| `data-agent` | **Replace** with `adapter-agent` | The work moves from "fetch more facts" to "put every source behind an interface". |
| `/cycle`, `/orient`, `/triage`, `/retro` | **Not used for the kit** | Still used for running the chess-tutor dashboard, unchanged. |
| — | **Add** `adapter-agent`, `wizard-agent`, `newcomer` | Below |
| — | **Add** `/kit-orient`, `/decouple`, `/parity`, `/coupling-scan`, `/adapter` | Below |

### New agents

| Agent | Kind | Owns | Phase | What it does |
| --- | --- | --- | --- | --- |
| `adapter-agent` | Implementation | `src/sources/**` (interfaces and adapters), `test/sources/**` | 1, later | Builds the GitHub, GitHub Projects and Render adapters behind `CodeHost`, `WorkTracker` and `DeployHost`. Later adds GitLab, Jira and others against the same shared conformance tests. |
| `page-agent` (retargeted) | Implementation | `src/page.ts`, `src/server.ts`, `src/dispatch.ts`, `public/**`, `test/page/**` | 1, 2 | Config-driven wording, the `repo` snapshot source, host-neutral startup, the `reference/` generator |
| `wizard-agent` | Implementation | `src/cli/**` (`init`, `doctor`, `glossary`), `templates/**`, `test/cli/**` | 3 | The deterministic commands and the files they write. Never writes `AGENTS.md` itself (see below). |
| `newcomer` | Tester, no repo knowledge | nothing | 3, before 4 | Starts in an empty folder with only the package and `AGENTS.md`. Runs the interview against a scripted set of answers, with GitHub and the host stubbed. Reports every place it got stuck, guessed or needed knowledge the docs don't give. It's a cheap rehearsal for the real pilot dev. |

**The coordinator (main session) owns the contracts:** `src/types.ts` (snapshot), the new `dashboard.config.schema.json` (config), `src/sources/types.ts` (the three interfaces), `AGENTS.md` (the interview script: it's a contract with three different CLIs, so it's written once and owned by one place), and the kit requirements.

### New skills

| Skill | What it does | Deterministic part (a script) | Phase |
| --- | --- | --- | --- |
| `/kit-orient` | Where are we? Reads `kit-plan.md` and reports the current phase, its "done when" checks (pass or fail), open decisions, and which tasks can start | Runs `/parity` and `/coupling-scan` and reads their results | All |
| `/decouple <hardcode>` | The recipe for one unit of phase 1 work: find every use of one hardcode, add the config field to the schema, route the code through it, prove nothing changed, then delegate it | — (recipe; calls `/delegate` and `/parity`) | 1 |
| `/parity` | Renders every committed snapshot with the code at a base commit and at HEAD, then diffs the HTML. Also builds a snapshot from fixtures both ways and diffs the JSON. Any difference fails, with the diff shown | ✅ all of it | 1, 2 |
| `/coupling-scan` | Counts project and vendor names (chess-tutor, `daveharmswebdev`, Render) **and conventions** (column names, the from-the-client label, Kind and priority values, the Done status, the CI workflow name, base branch, health path, issue numbers in page text) outside the config. Phase 1 is done when the count is zero | ✅ all of it | 1, 2 |
| `/adapter <kind> <provider>` | Scaffolds a new adapter and runs the conformance tests every adapter of that kind must pass | ✅ scaffold and tests | Later |

### How a phase 1 task flows

```mermaid
flowchart LR
  O["/kit-orient<br/>pick the next hardcode"] --> D["/decouple &lt;hardcode&gt;<br/>coordinator scopes it,<br/>adds the config field"]
  D --> L["/delegate<br/>adapter-agent or page-agent<br/>in a worktree"]
  L --> G{"Gates"}
  G -- "pnpm test · typecheck" --> G2{"/parity:<br/>same HTML?"}
  G2 -- yes --> G3{"/coupling-scan:<br/>count went down?"}
  G3 -- yes --> R["reviewer"]
  R --> PR["PR with K-IDs<br/>+ Client note"]
  G2 -- no --> L
  G3 -- no --> L
  PR --> O
```

### Kit requirement IDs

Briefs, commits and PRs cite these the same way they cite P/D/O today. They'd live in `docs/kit-requirements.md`.

| ID | Requirement |
| --- | --- |
| K-1 | **No coupling.** The engine names no project, no person and no vendor outside an adapter, a hosting recipe or the config. |
| K-2 | **Parity.** While generalizing, every committed snapshot renders the same HTML as before. |
| K-3 | **Deterministic setup.** The same interview answers always produce the same files, whichever CLI or model ran the interview. |
| K-4 | **Adapters are swappable.** Every adapter of a kind passes the same conformance tests; the engine only talks to the interface. |
| K-5 | **Honest when unsupported.** An unsupported provider, host or missing adapter stops setup, or shows a plain-words reason on the page (P-2). It never half-works. |
| K-6 | **Runs anywhere.** The page runs from the container recipe on any host, with no host-specific code in the engine. |

### Where all this lives

| Phase | Tooling lives in |
| --- | --- |
| 1 | This repo's `.claude/`, next to the existing daily-ops tooling. During phase 1, `adapter-agent` takes over `data-agent`'s files in `.claude/ownership.json`. |
| 2 onward | The `client-dashboard` repo gets its own `.claude/` with the kit set. This repo keeps only the daily-ops set it needs as a thin project repo. |

**Orchestration (Nov 29):** no separate kit cycle. `/cycle kit` and `/orient kit` run the existing skills on board 7, with the kit gates (`/parity`, `/coupling-scan`) added to `/delegate`'s verification and a stop when the phase's "Done when" is met. `/orient kit` replaces the planned `/kit-orient`. `board.ts` picks the board from the `kit` label, and `ready.ts --kit` lists board 7.

**Build it as needed (revised Nov 29):** `/coupling-scan`, `/parity` and `/decouple` before phase 1 starts; phase 1's work goes to the existing `data-agent` and `page-agent`. `adapter-agent` and `/adapter` wait until the interfaces are built (Later). `wizard-agent` and `newcomer` at phase 3.

> Dave:

---

## 12. Open decisions

| # | Decision | Options | My recommendation | Your answer |
| --- | --- | --- | --- | --- |
| 1 | Where is the package published? | GitHub Packages (private to the 40AU org) · public npm | **GitHub Packages, private**: it carries the 40AU brand and isn't a public product yet | ✅ **Your GitHub, public, for now.** Later it moves to a 40AU repo, probably on GitLab. Note: GitHub's npm registry asks for a token even for public packages, so for now teams install from the public repo at a version tag (`pnpm add github:daveharmswebdev/client-dashboard#v0.1.0`), with no token needed. |
| 2 | May the AI draft glossary wording? (section 7) | Strict · Draft and approve · Free | **Draft and approve** | ✅ **Draft and approve** |
| 3 | Which GitHub org owns the new repo, and what's it called? | A 40AU org (name?) · your personal account for now, moved later | **A 40AU org, if you can create repos there.** The name could be `client-dashboard`. | ✅ **`daveharmswebdev/client-dashboard`**, public (with decision 1) |
| 4 | Is there a second project and dev for the pilot? | Name them · not yet | — | ✅ **Revised Nov 29: two pilots.** First `my-team-is-better` (Dave's own project), straight after the slim phase 1, as phase 1b. The 40AU dev and project for phase 4 are still chosen at phase 3. |
| 5 | Do we ship our hub-and-spoke dev setup (`.claude/` agents, hooks, `/cycle`) **to teams using the kit**? | Yes · No · Later, as a separate offering | **No**: it's how a dashboard gets built, not the product | ✅ **Not as-is.** Revised Nov 29: a small, CLI-neutral hub-and-spoke **example** is part of the AI tooling pack, offered at `init`'s last step (section 4). |
| 6 | Which hosting recipes ship in v1? (section 5) | Container + Render · Container only · Container + Render + one named host | **Container + Render**: the container covers Railway, AWS, GCP and Azure; Render keeps chess-tutor working | ✅ **Container + Render** |
| 7 | Did I get "HTML to model" right? (section 8) | Yes · you meant something else | — | ✅ **Clarified: a generic version of this dashboard's HTML becomes the model files** that AI CLIs are pointed at (section 8) |
| 8 | Agents and skills (section 11): is this the right set? | Yes · add · cut | **Yes**, built as needed | ✅ **Yes, as planned** |
| 9 | Where is kit work tracked? | A new GitHub board for the kit · board 6 with a "kit" label | **A new board**: keeps chess-tutor's daily ops readable | ✅ **A new board for the kit** |
| 10 | *New, from decision 1:* if 40AU works on GitLab, the **pipeline** is coupled too. Snapshots are built by a GitHub Action. A GitLab project would need a GitLab CI job doing the same thing. | Keep the pipeline a plain script (`snapshot` + commit) with thin GitHub Actions and GitLab CI wrappers · GitHub Actions only for v1 | **Plain script + thin wrappers**: the wrappers are about 30 lines each. Also, GitLab becomes the first "later" adapter, ahead of Bitbucket. | ✅ **Plain script + thin wrappers** |
| 11 | How does the kit help teams build the demo and events? (section 6) | Contract + blueprint + setup issue · blueprint prompt only · setup issue only | **All three**: the issue is the handoff, the blueprint the how, the contract check the proof. The page section turns on only when the check passes. | ✅ **Contract + blueprint + setup issue** |
| 12 | Who opens the setup issue in the app repo? | The kit, using the dev's own `gh` login, after showing the issue and asking · the kit prints the issue text for the dev to file | **The kit, after asking**: the dashboard's own token stays read-only. On GitLab later, the same with `glab`. | ✅ **The kit, after asking** |
| 13 | Events carry generic `values` instead of named fields per code? (section 6) | Yes · keep named fields | **Yes**: otherwise each app's event codes end up written into the engine | ✅ **Generic values** |
| 14 | Also ship a Claude Code plugin (marketplace) in the repo? (section 1) | Yes, in v1 · later · no | **Later** | ✅ **No plugin. Instead, the AI tooling pack:** neutral prompts, blueprints, and example agents and skills that `init`'s last step writes in the format of the project's CLI (section 4) |
| 15 | Which CLIs does `ai install` support in v1? | Claude Code + Copilot · all three · Claude Code only | **Claude Code + Copilot**: Claude Code is what most 40AU devs use, and Copilot is what clients like HCA require. Codex next. The researcher confirms each CLI's exact file layout first. | |

---

## 13. Decision log

Settled items move here with the date.

| Date | Decision |
| --- | --- |
| 2026-11-29 | **Phase 1 slimmed to config only.** Hardcodes move into `dashboard.config.json`; demo, events and Progress vs plan become optional. The three interfaces, the `repo` snapshot source, the container recipe, host-neutral startup and the `pipeline` command move to Later, to be shaped by a second implementation instead of guessed from one. From the review in `kit-plan-critique.md`. |
| 2026-11-29 | **Decision 4 revised: the first pilot is `my-team-is-better`, as phase 1b**, a copy of this repo with its own config, before the package is extracted. It tests different column names, a missing column, a different label and health URL, two Render services, and a project with no glossary or client notes. A 40AU dev's project remains the phase 4 pilot. |
| 2026-11-30 | **Phase 1b settled:** the copy `dashboard-my-team-is-better` is **public** (its data is already public in `my-team-is-better`); its Render service uses the **`starter`** plan, same as here; **`my-team-is-better-api`** is "the app" for health and version live; the digest shows **PR titles, marked as titles**, with no `## Client note` added to `my-team-is-better` (settles "Open for 1b"). |
| 2026-11-28 | GitHub only for v1; leave room for GitLab and Bitbucket |
| 2026-11-28 | Use the FortyAU design system (`DESIGN.md`, `tokens.css`) |
| 2026-11-28 | Keep the current sections |
| 2026-11-28 | The setup is an AI-run interview that works in Claude Code, Copilot CLI and Codex |
| 2026-11-28 | ~~The kit is built in a new repo from day one.~~ Reversed the same day: see the next row. |
| 2026-11-28 | Engine as a versioned package plus a thin repo per project, not a template repo (section 2) |
| 2026-11-28 | Setup is deterministic: the AI asks the questions, scripts write every file (section 3) |
| 2026-11-28 | The config shape in section 5 is the starting point |
| 2026-11-28 | **Not coupled to Render.** Deploy status is an optional adapter; the page runs on any host from a container recipe; the server reads snapshots from the repo by default instead of relying on a redeploy (section 5) |
| 2026-11-28 | Kit work gets its own agents and skills; `/cycle` and the other daily-ops skills aren't used for it (section 11) |
| 2026-11-28 | **Abstract in place, then extract.** Phase 1 turns this repo into a generic engine plus chess-tutor's config, with the live page as the safety net. Phase 2 moves the engine to a new 40AU repo as the package, and this repo becomes the first thin project repo. |
| 2026-11-29 | **Decision 14: no Claude Code plugin. The kit ships an AI tooling pack instead**: prompts, blueprints, and example agents and skills in a neutral format, written out by `init`'s last step for the project's CLI (Claude Code, Copilot or Codex). Clients may forbid Anthropic models (e.g. HCA: Copilot with OpenAI models), so nothing in the pack depends on Claude, and the facts-only rules are enforced in CI. |
| 2026-11-29 | **Decision 5 revised:** the hub-and-spoke setup still doesn't ship as-is, but a small CLI-neutral example of it is in the AI tooling pack. |
| 2026-11-29 | **Decision 13: events carry generic `values: { name: number }`**, and each glossary entry says which value to show and its unit. This is events feed version 2. The kit still reads chess-tutor's version 1 and maps it, and the deploy `commit` link stays a built-in field. |
| 2026-11-29 | **Decision 12: the kit opens the setup issue with the dev's own `gh` login**, after showing the title and body and asking to confirm (`glab` on GitLab later). The dashboard's token stays read-only. |
| 2026-11-29 | **Decision 11: the kit helps teams build the demo and events with a contract, a blueprint and a setup issue.** The issue (in the app repo) hands off the work, the blueprint prompt says how, and `doctor` checks the result. The page section turns on only when `doctor` passes. |
| 2026-11-28 | **Decision 10: the pipeline is a plain command in the package, with thin CI wrappers.** The scheduling decision and build-and-commit logic move out of the workflow YAML. v1 ships the GitHub Actions wrapper; a GitLab CI wrapper comes with the GitLab adapter, which is now first in line ahead of Bitbucket. |
| 2026-11-28 | **Decision 9: kit work is tracked on a new GitHub Projects board.** Phase 1 issues live in this repo, later issues in `client-dashboard`; all of them sit on the kit board. Board 6 stays for chess-tutor's daily ops. |
| 2026-11-28 | **Decision 8: the agents and skills in section 11 are the set.** Built before phase 1: `/coupling-scan`, `/parity`, `/decouple`, `adapter-agent`. The rest are built when their phase starts. |
| 2026-11-28 | ~~Decision 7: "HTML to model" is `reference.html`, a static page with sample data.~~ Then ~~the dashboard's real pages, rendered from chess-tutor's snapshots~~. Clarified the same day: see the next row. |
| 2026-11-28 | **Decision 7 (clarified): "HTML to model" is a generic version of the HTML this dashboard uses**: the real page templates rendering sample snapshots for a made-up project into `reference/`, regenerated each release and checked in CI. `AGENTS.md` points every AI CLI at it before it writes client-facing HTML. Setup itself stays template-driven. |
| 2026-11-28 | **Decision 6: v1 ships two hosting recipes:** a container (`Dockerfile`, with printed steps for Railway, Cloud Run, App Runner, Azure Container Apps and Fly) and Render (`render.yaml`). Host-specific recipes come later, only if needed. |
| 2026-11-28 | **Decision 5: the hub-and-spoke dev setup is not in the kit.** `init`'s last step offers it: "Run this command to create a hub-and-spoke dev setup." The line appears once that setup is packaged on its own. |
| 2026-11-28 | **Decision 4: the pilot project and dev are chosen at phase 3**, not now. Phases 1–3 don't depend on them. |
| 2026-11-28 | **Decision 3: the kit's repo is `daveharmswebdev/client-dashboard`.** |
| 2026-11-28 | **Decision 2: glossary wording is draft and approve.** The AI may suggest labels, marked `"draft": true`. The page never shows a draft; a person edits or approves each one, and it goes live when the PR merges. |
| 2026-11-28 | **Decision 1: the kit lives on Dave's GitHub, public, for now**, installed from the repo at a version tag. It moves to a 40AU repo later, probably on GitLab. (This supersedes "a new 40AU repo" for phase 2.) |
