# Client dashboard kit: requirements

Derived from `kit-plan.md` (section 11). These **K** IDs are for the work of turning this dashboard into a reusable kit. They're cited in briefs, commits, PRs and reviews alongside the dashboard's own P/D/O IDs in `docs/requirements.md`, which every kit change must also keep.

| ID | Requirement | Checked by |
| --- | --- | --- |
| K-1 | **No coupling.** The engine names no project, no person and no vendor outside an adapter, a hosting recipe or the config. This covers process conventions too (column names, labels, Kind and priority values, the Done status, workflow names, base branch, health path), not just names. | `node --no-warnings .claude/scripts/coupling-scan.ts` (a phase 1 PR only ever lowers the count; phase 1 is done at 0) |
| K-2 | **Parity.** While generalizing, every committed snapshot renders the same HTML as before. | `node --no-warnings .claude/scripts/parity.ts` |
| K-3 | **Deterministic setup.** The same interview answers always produce the same files, whichever CLI or model ran the interview. | Phase 3 tests |
| K-4 | **Adapters are swappable.** Every adapter of a kind passes the same conformance tests; the engine only talks to the interface. | Later, with the interfaces |
| K-5 | **Honest when unsupported.** An unsupported provider, host or missing adapter stops setup, or shows a plain-words reason on the page (P-2). It never half-works. | Tests per feature |
| K-6 | **Runs anywhere.** The page runs from the container recipe on any host, with no host-specific code in the engine. | Later, with the container recipe |

Vendor names (Render) are reported by the coupling scan but don't count toward K-1 in phase 1: Render stays the deploy and page host until the `DeployHost` interface and the container recipe are built (`kit-plan.md` section 10).
