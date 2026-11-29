# Critique of kit-plan.md

Nov 29, 2026 · review by Claude, requested by @Dave · checked against the code at `0cb1777`

**Verdict:** the approach isn't wrong, but the plan is aimed at the wrong risk. It optimises setup (interview, three CLIs, hosting recipes) when what decides adoption is whether another project's process can feed the page at all. It also generalises everything from one project before a second one has been tried.

## 1. Biggest weaknesses, ranked

1. **The real prerequisite is the team's process, not setup (§4, §6).** The page needs a Projects v2 board with a "Needs you" column, issues that name requirement IDs, a glossary, and client notes on PRs. The code also assumes `Kind = Epic`, priorities `P0–P3`, a `from-you` label, a "Done" status, base branch `main` and a workflow named `CI` (`src/fetch/digest.ts`, `src/fetch/progress.ts`, `src/fetch/status.ts`). A typical client project has none of these, so three of the four "core" sections come up empty or degraded. Confidence: high (code and experience).
2. **Every abstraction is designed from n=1, and the second project comes last (decision 4, §10).** Interfaces, config shape, contracts and the wizard are all fixed before anyone tries a different project. The `newcomer` agent with stubbed GitHub tests the docs, not reality. Confidence: high (plan text).
3. **Client permission isn't in the plan (§9).** Issue titles, PR text and commit messages leave the client's repo for another repo and a host, behind one shared password. A client that polices which model you use will police this, and the plan spends its effort on CLI neutrality instead. Confidence: medium (experience; 40AU's contracts unknown).
4. **Too much surface for one maintainer (§5, §6, §7, §4).** v1 has three interfaces, two snapshot sources, two hosting recipes, three glossary pathways, two module contracts with `doctor` checks, and a tooling pack emitted for two or three CLIs. Confidence: high.
5. **No owner once dashboards are live.** Nothing says who fixes a wrong client-facing page at 7am, who upgrades N thin repos, or who holds the kit when Dave is on a client. Confidence: high (absent from the plan).

## 2. Pushback on decisions

- **Decision 4 (pilot at phase 3):** name the pilot now, and run it right after a slimmed phase 1 by copying this repo with a different config. Package once it's known what varies; §2's package argument holds at ten dashboards, not two. Confidence: high.
- **Decisions 14, 5, 15 and the AI-run interview:** cut the tooling pack and make `init` an ordinary interactive prompt. The plan already says a dev can fill in `answers.json` by hand, so the AI adds nothing deterministic, and a plain prompt works under every client's rules. A neutral format with per-CLI emitters is a transpiler for three vendors' moving formats. Answer to 15: "none". The hub-and-spoke example is unrelated to the product; the first answer to 5 was right. Confidence: high.
- **`repo` snapshot source as default (§5):** defer it. It rewrites the server's data layer (date listing, the 14-day video look-back, the damaged-day fallback) and puts a second GitHub token on the host. Chess-tutor stays on `disk` in the plan's own config sketch, so the live page never proves the default path. Ship `disk` plus redeploy-on-push or a deploy hook. Confidence: high (code and plan).
- **Three interfaces in phase 1 (§5, K-4):** don't. One adapter per interface proves nothing, and the sketches already don't fit the code (see part 5). Move hardcodes to config now and cut the interface when the GitLab adapter is written. Confidence: high.
- **Decisions 11, 12, 13 (demo and events contracts):** defer all three. Keep demo and events working for chess-tutor behind a flag. `values` plus `show: {value, unit}` is a small formatting language invented for one consumer. Confidence: medium-high.
- **Decision 7 (`reference/`):** it has no v1 user. §8 says projects can't change the renderers, and there's no extension point for custom sections. Keep the sample snapshots as fixtures and drop the generated HTML. Confidence: medium-high (plan text).
- **Decisions 1 and 3 (personal public repo):** put it in a 40AU org before the pilot. Every thin repo pins the install URL, and it publishes 40AU's logo and design system from a personal account. Confidence: medium.
- **Decision 2 (draft and approve):** fine, but the enforcement claim in §4 is hollow. CI can check that a `draft` flag is gone; it can't check that a person removed it. Reword P-1 for the kit as "no AI at render time; a named person is accountable for all wording". Confidence: high.
- **Pathway B (§7):** cut it. A parser for arbitrary requirements docs is unbounded, and pathway C covers it. Confidence: medium-high.

## 3. What's missing

- **Actions minutes.** `snapshot.yml` and `demo.yml` each tick 72 times a day. In a private repo (the §9 default) each job bills at least a minute: about 2,200 minutes a month per dashboard, 4,400 with the demo. Confidence: medium-high; check current billing and 40AU's plan.
- **The merge ping.** It needs a workflow and a token with Contents write on the dashboard repo, stored in the app repo (chess-tutor's `.github/workflows/dashboard-dispatch.yml`). Neither the interview nor the checklist mentions it, and pathway A depends on it. Confidence: high (code).
- **Upgrades.** O-4 promises every old snapshot still renders, but the kit's CI can't see private project snapshots. An upgrade needs a local "render all my snapshots" check. Confidence: high.
- **Packaging.** Installing TypeScript source from a git tag, with a `bin` for `pnpm dlx`, needs a build step or tsx everywhere, since Node won't strip types under `node_modules`. Spike it before phase 2. Confidence: medium.
- **Also absent:** per-dashboard hosting cost and who pays, password rotation and client offboarding, projects with more than one repo, and uptime monitoring (O-3).

## 4. Scope and sequencing

It's too much for v1. Suggested order:

1. Name the pilot and write down its code host, tracker, deploy host and whether it has requirement IDs.
2. Slim phase 1: config file, hardcodes out, demo and events behind flags, progress (D-3) made optional. No interfaces, `repo` source or pipeline rewrite.
3. Pilot by copying the repo, with Dave beside the dev.
4. Then package, `init` and `doctor`.

The estimates aren't believable. The POC was planned at 5–7 days (`dashboard-plan.md`); it has taken 13 calendar days and 39 briefs, and D-7 is still unbuilt. Phases 1–3 carry more work in 8–9 days, before the tooling §11 says to build first. Expect four to six weeks as written. Confidence: medium.

## 5. Claims that don't match the code

- **Board owner (§5 config):** `fetchBoard` queries `user(login:)` only. An org-owned board, which every 40AU project would have, needs a different query. Confidence: high.
- **`mergedPullRequests(since)`:** progress uses every merged PR ever as evidence, and `restAll` stops silently at 1,000, which breaks P-2 on a mature repo. Confidence: high.
- **`WorkTracker.items()`:** the sketch omits issue body, state, kind and the repo filter, all of which the digest and progress use. Confidence: high.
- **"Thin wrappers, ~30 lines" (decision 10):** today's `plan` job needs no checkout or install, so a skipped tick costs seconds. A `pipeline` command in a package needs both on all 72 ticks. The table also ignores `demo.yml`: 224 lines with its own plan job, `@chess-tutor/web`, a hardcoded `apps/web/demo-output/demo.webm`, ffmpeg and the release upload. Confidence: high.
- **"Release assets on a private repo can't be played" (§9):** the page already plays video through the server's `/demo/:file` proxy; a token on that fetch would handle private assets. As written, v1 has a private default, a demo module and R2 under "later", so no working video. Confidence: medium-high.
- **Demo contract (§6):** it omits that the app's health endpoint must return `{ ok, commit }`, which `waitForLiveVersion` requires, and that the wait also calls Render. Confidence: high.
- **Tokens (§9):** the host already holds `GH_DISPATCH_TOKEN` with Actions write (`render.yaml`), which the table leaves out and P-6 contradicts. A fine-grained token can't be scoped to one board, and probably can't read user-owned boards at all. Confidence: high on the first, medium on the second.
- **`/coupling-scan` as the done-check (§11):** it counts names. The couplings that will bite are the conventions in part 1, which it can't see. Confidence: high.
- **§1 flowchart:** it still shows the plugin marketplace path that decision 14 removed.

## 6. Questions before phase 1

1. Which project and dev are the pilot, and what do they use for code, tracking and deploys?
2. What did the COO actually ask for: how many projects, and by when? Would three dashboards set up by hand satisfy him?
3. Is HCA's code on github.com with Projects? If not, the CLI neutrality buys that client nothing.
4. Who at 40AU or the client signs off on client data going to a dashboard repo and host?
5. Who owns a dashboard after setup, and the kit when Dave is unavailable?
6. May 40AU's brand sit in a public personal repo, and why not a 40AU org now?
7. Is a page with PR titles instead of client notes, and no progress section, still worth showing a client?
