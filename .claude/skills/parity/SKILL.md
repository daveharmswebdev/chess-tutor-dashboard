---
name: parity
description: Check that every committed snapshot still renders byte-identical HTML compared with a base commit (K-2), for client-dashboard kit phase 1 work. Use before accepting any phase 1 spoke return or opening a phase 1 PR, or when the user asks whether a change altered what the client sees.
allowed-tools: Bash(node --no-warnings .claude/scripts/parity.ts*) Bash(git *)
---

Run the parity check and report the result plainly.

1. Pick the base. Default: the merge-base of HEAD and `origin/main` (no flag). For a spoke's worktree, run it inside that worktree, so the working tree is the spoke's code. To compare two specific points, pass `--base <ref>`.
2. Run `node --no-warnings .claude/scripts/parity.ts [--base <ref>]`.
3. Report:
   - **PASS:** "Parity passes: N pages byte-identical against <sha>."
   - **FAIL (exit 1):** the pages that differ and the diff it printed. A phase 1 change must not change what the client sees, so the round is rejected unless the difference is intended. An intended difference is page text that named chess-tutor becoming config-driven text that reads the same for chess-tutor's config. In that case, say so and show the lines.
   - **Error (exit 2):** the setup or render failure, word for word.

It renders the working tree's `snapshots/` through each tree's own server, with a fixed clock (one hour after the newest snapshot) and a fetch stub, so only the code differs. It never writes to `snapshots/` (P-5) and makes no network calls (P-6). If `buildApp`'s options change in a way the base can't accept, update `.claude/scripts/render-all.ts` to pass both shapes rather than skipping the check.
