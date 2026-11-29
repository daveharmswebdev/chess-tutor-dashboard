---
name: coupling-scan
description: Count how much of chess-tutor, its owner and its process conventions (column names, labels, Kind and priority values, Done status, CI workflow name, base branch, health path, issue numbers in page text) is still hardcoded in the engine instead of the config (K-1). Use to measure client-dashboard kit phase 1 progress, before accepting a phase 1 round, or when the user asks how coupled the code still is.
allowed-tools: Bash(node --no-warnings .claude/scripts/coupling-scan.ts*) Bash(git *)
---

Run the scan and report the count against the baseline.

1. Run `node --no-warnings .claude/scripts/coupling-scan.ts --summary` for the counts. Drop `--summary` to list every hit with its file and line.
2. Report the counted total (names + conventions), the change from the baseline, and the files still carrying hits. The baseline was 56 counted hits in 14 files at `2f7bbd7` (Nov 29, 2026), plus 21 Render hits reported but not counted (#45).
3. For a phase 1 round, the count must go down and no new rule may appear. A round that adds a hit is rejected, unless it moves a value into the config and the new hit is the fallback default (say so).

Phase 1 is done when `--max 0` exits 0. Vendor hits (Render) don't count in phase 1, because Render stays the host until the `DeployHost` interface is built (`kit-plan.md` section 10). Comments are ignored, both whole-line and trailing. The scan sees only what its rules name, so add a rule in `.claude/scripts/coupling-scan.ts`, with a test, when a new convention turns up. The `my-team-is-better` pilot (phase 1b) is the real check.
