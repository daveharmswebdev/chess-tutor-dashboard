---
name: decouple
description: The recipe for one unit of client-dashboard kit phase 1 work, moving one hardcoded value or convention (a repo name, a column name, a label, a workflow name) out of the engine and into dashboard.config.json without changing what the client sees. Use when working a phase 1 issue (#46–#50 on board 7) or when the user names a hardcode to remove.
---

One hardcode at a time, so every round has a clean parity result.

1. **Find every use.** Run `node --no-warnings .claude/scripts/coupling-scan.ts` and grep the value itself. List each file and line, including tests and fixtures that assert it.
2. **Add the config field (coordinator).** Add it to `dashboard.config.schema.json` and to chess-tutor's `dashboard.config.json` with today's value, and to the `my-team-is-better` fixture config with that project's value. Absent-able values (an In Review column, a commit in the health answer) are optional fields with the absent case tested. Commit this first: it's the brief's base commit and its contract file.
3. **Delegate the wiring** with `/delegate`, to data-agent (fetchers, `scripts/`) or page-agent (page, server, dispatch). The brief cites the K and P/D/O IDs, names the field and its contract, and says the value must come only from the loaded config, with no fallback literal except in the loader.
4. **Verify the return**, on top of `/delegate`'s own checks:
   - `/parity` passes: the client sees the same page.
   - `/coupling-scan`'s count went down by the hits listed in step 1, and nothing new appeared.
   - The `my-team-is-better` fixture config produces its own value (a test shows it).
5. **Ship** the round as a PR with a `## Client note` ("Nothing visible changed" when that's true), and tick the hardcode off on its issue.

If a hardcode turns out to be a behaviour, not a value (a whole section that only makes sense for one project), stop. Raise it on the issue: it belongs in an optional module (#49), not the config.
