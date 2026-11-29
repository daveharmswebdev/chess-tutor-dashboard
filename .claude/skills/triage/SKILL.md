---
name: triage
description: Turn findings from spoke or reviewer returns, or untracked gaps from /orient, into chess-tutor-dashboard GitHub issues the user can read — dedupe against open and closed issues, cluster repeated symptoms, set Kind/Priority on board 6, add blocked-by links, and batch once per round.
argument-hint: "[findings.json or description]"
---

# Triage

Input: `$ARGUMENTS`: usually findings from this round's returns, or `/orient`'s
untracked gaps. `blocking` findings on the work in hand are **not** issues: they go into
the next round of that work. Skip `minor` findings unless one is cheap and clearly worth
tracking.

Filing is outward-facing and the user reads the tracker, so do the whole batch in one
pass and report what you did. **The tracker's failure mode is volume, not missed
findings.** Before filing a P3 Engineering issue, ask whether anyone will ever pick it
up. If not, a sentence in the PR description is enough.

**Wrong repo?** A gap that needs a change in chess-tutor itself (a new field in
`/api/health`, the `/ops/daily-stats` endpoint, the PR client-note section, the demo
spec) is filed in **daveharmswebdev/chess-tutor**, where its own flow builds it. Note the
issue number in the dashboard issue that waits on it.

## For each finding or gap

1. **Search before filing**, in both states, by symptom and by file:
   ```bash
   gh issue list --state all --limit 20 --search "<2-4 distinctive words> in:title,body"
   gh issue list --state all --limit 20 --search "<file path or function>"
   ```
   A closed issue with the same symptom is a regression: comment and reopen it rather
   than filing a new one.
2. **Cluster check.** If three or more open issues share a root cause, don't file a
   fourth symptom. Propose an Epic that names the design flaw, and link the members as
   sub-issues.
3. **File it** only when 1–2 found nothing. Write it **for the user**, who doesn't read code:
   - **Title:** what goes wrong or what becomes possible on the page, in plain words.
   - **Body:** the sections `## What you'll be able to see` (or, for a bug,
     `## What goes wrong`), `## How to check it`, `## Done when` (with P/D/O requirement
     IDs), and a collapsed `<details><summary>Technical notes</summary>` with the evidence
     (command and output, file:line, snapshot field), how it was found (issue, round,
     agent), and a suggested fix if it's obvious.
4. **Put it on the board.** A gap in the client-dashboard kit's work (from `/cycle kit` or
   `/orient kit`) is created with `--label kit` first. `board.ts` reads the label and puts
   `kit` issues on board 7, everything else on board 6:
   ```bash
   node --no-warnings .claude/scripts/board.ts <n> --kind <Kind> --priority <P> --status Todo
   ```
   - **Kind:** `Feature` or `Bug` only when someone *viewing the dashboard* would notice
     (a wrong or missing fact, a broken panel, a page that doesn't load). Otherwise
     `Engineering` (tests, fetcher internals, tooling, docs). `Epic` for an umbrella.
   - **Priority:** P3 by default. P2 needs a concrete reason (the client would see it,
     it costs money, it blocks planned work). Anything that makes the page show a wrong
     fact or hide bad news (P-1, P-2, P-7) is at least P2. **P0 and P1 are the user's
     call**: `board.ts` refuses them without `--user-approved`. Propose them in the report
     and set the status to `Needs you`.
   - A decision only the user can make (client-facing wording, a paid service or new key,
     what the client gets to see) goes to `Needs you` with the question written at the
     top of the issue.
5. **Dependencies.** If it can't start until another issue lands, link it:
   ```bash
   id=$(gh api repos/daveharmswebdev/chess-tutor-dashboard/issues/<blocker> --jq .id)
   gh api -X POST repos/daveharmswebdev/chess-tutor-dashboard/issues/<n>/dependencies/blocked_by -F issue_id=$id --silent
   ```
   GitHub can't link across repos this way: for a chess-tutor blocker, write
   `Waits on daveharmswebdev/chess-tutor#<n>` at the top of the body and set the status
   to `Todo` with a comment, not READY work.
   Add it as a sub-issue of the Epic it belongs to (`.../issues/<epic>/sub_issues -F sub_issue_id=<id>`).

## Report

| Finding / gap | Result | Board |
|---|---|---|
| … | #n new / #n existing (commented) / cluster #epic / chess-tutor#n / not filed: <reason> | Kind, Priority, blocked by |
