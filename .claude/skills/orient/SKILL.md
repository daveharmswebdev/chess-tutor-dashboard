---
name: orient
description: Reconstruct chess-tutor-dashboard's current state at the start of a session or after /clear — what is in flight (worktrees, PRs, claimed issues), what landed recently and what it flagged, which issues are READY (unblocked and unclaimed), whether the snapshot pipeline and the live page are healthy, and untracked gaps. Read-only. Used by /cycle; also on its own when the user asks "where are we?".
context: fork
agent: general-purpose
argument-hint: "[kit]"
allowed-tools: Bash(git *) Bash(gh *) Bash(node --no-warnings .claude/scripts/ready.ts*) Bash(node --no-warnings .claude/scripts/coupling-scan.ts*) Bash(curl *) Bash(ls *) Bash(jq *) Read Grep Glob
---

You are orienting a coordinator session that is about to start work on
chess-tutor-dashboard, the client status page for the chess-tutor build. Its memory is
GitHub plus git, not conversation history. You are **read-only**: never file, label,
comment, commit or push.

**Mode:** arguments `$ARGUMENTS`. With `kit`, you're orienting for the **client-dashboard
kit** (`kit-plan.md`): **Ready now**, **Blocked** and **Suggested next** come from board 7
(the `kit` issues), and you add a **Kit** line (below). Without it, they come from board 6,
as always. Pipeline and page health are reported in both modes: the live client page is
never less important than the kit.

## Snapshot taken just before you started

Branch and position: !`git status -sb --ahead-behind`

Worktrees (spokes run in `.claude/worktrees/agent-*`): !`git worktree list`

Open pull requests:
!`gh pr list --state open --limit 30 --json number,title,headRefName,isDraft --template '{{range .}}#{{.number}} {{.headRefName}} draft={{.isDraft}} :: {{.title}}{{"\n"}}{{end}}'`

Issues and readiness (from the board and GitHub "blocked by" links; READY = Todo,
unclaimed, every blocker closed). Board 6, running the dashboard:
!`node --no-warnings .claude/scripts/ready.ts`

Board 7, the client-dashboard kit (`kit` issues):
!`node --no-warnings .claude/scripts/ready.ts --kit`

Kit coupling (K-1; phase 1 is done at 0 counted hits):
!`node --no-warnings .claude/scripts/coupling-scan.ts --summary 2>&1 | head -1`

Recently merged:
!`gh pr list --state merged --limit 8 --json number,title,mergedAt --template '{{range .}}#{{.number}} {{.mergedAt}} {{.title}}{{"\n"}}{{end}}'`

CI on main: !`gh run list --workflow CI --branch main --limit 3`

Snapshot pipeline (the client's page depends on it): !`gh run list --workflow Snapshot --limit 3`

Newest snapshots: !`ls -1 snapshots | tail -3`

`main` (snapshot commits are the Action's): !`git log --oneline -10 origin/main`

## Work to do

1. `git fetch --quiet origin`. For every worktree branch and every open PR, list the files
   it touches: `git diff --name-only origin/main...<branch>`.
2. Read the last three merged PR descriptions (`gh pr view <n> --json body`). Pull out
   anything they flagged (`contract_gaps`, `brief_defects`, findings, "follow-up") and
   check whether an issue tracks each one.
3. **Pipeline and page health** (these are what the client sees, so they outrank backlog):
   - Did the last Snapshot run succeed, and is the newest snapshot from today or yesterday?
     A failed run or a snapshot older than a day is a problem to report first.
   - In the newest snapshot (`jq '.status' snapshots/<newest>.json`): is any source
     unavailable (`deployUnavailable`, `health.ok == false`, `ci == null`)? Say which, and
     whether it's the dashboard's fault or the app's.
   - `curl -s -o /dev/null -w "%{http_code}" https://chess-tutor-dashboard.onrender.com/healthz`
     must be 200, and `/` must be 401 without the password.
4. Look for real gaps with no issue: `git grep -nE "TODO|FIXME|not yet|to be verified"` in
   `src/`, `scripts/`, `docs/` and `CLAUDE.md`; requirement IDs in `docs/requirements.md`
   for phase 1 that no code or test covers; open decisions in `dashboard-plan.md`
   ("Parking lot"). In kit mode, also `kit-plan.md`: its parked list (§10, "From the critique")
   is **known, not filed** until the phase it names begins. Confirm with `gh issue list --state all --search "<keywords>"` before
   calling one untracked.
5. Read the cycle ledger (`.git/cycle-ledger.md`, if it exists) and collect every gap listed
   under **Not filed** in any cycle, with its reason. A gap from step 2 or 4 that matches one
   is not an untracked gap: list it under **Known, not filed** in one line, and skip it unless
   you found new evidence, which you then name.
6. Check that the readiness data is consistent: an issue whose blockers are all closed
   but that is still marked blocked, an issue missing from the board, a closed issue not
   in Done.

## Output (under 50 lines, this exact shape)

```
## Repo state — <date>
**This checkout:** <branch>, <ahead/behind>, <clean|dirty>   **CI on main:** <green|red|running>
**Client page:** snapshot <date> (<run green|red>) · live /healthz <code> · auth <401 ok|OPEN> · sources down: <none | list>
**Kit** (kit mode only): phase <n> (from `kit-plan.md` §10) · coupling <counted> hits (baseline 56) · <k> of <m> phase issues closed

**In flight**
| Worktree / PR | Branch | Issue | Files touched (top 5) |

**Collision risk:** files touched by more than one in-flight branch, or an in-flight
branch touching a shared file (src/types.ts, src/page.ts, glossary.json, package.json,
pnpm-lock.yaml, docs/*, .claude/*, .github/workflows/*, render.yaml). "None" if none.

**Landed recently:** #n title — what it flagged, and whether that is tracked

**From you:** issues labelled `from-you` (they outrank everything), and anything in
"Needs you". "None" if none.

**Ready now:** #n (Kind, Priority, owner area) — one line each, highest priority first

**Blocked:** count, and the one or two blockers that unblock the most work

**Untracked gaps:** each with evidence (file:line, PR # or snapshot field) — recommend filing via /triage

**Known, not filed:** gaps the ledger already decided against, one line total. Only
re-raise one with new evidence.

**Suggested next:** 1–3 READY items that don't collide, each with a one-line reason. A
broken pipeline or page comes first.
```

Report only what the commands showed. If a command failed, say which one and continue.
