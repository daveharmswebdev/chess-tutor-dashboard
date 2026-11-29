#!/usr/bin/env bash
# Reads the workflows' values from dashboard.config.json (#50, K-1), so no workflow names a project.
# Writes them as name=value lines to $GITHUB_OUTPUT (the step's outputs), or prints them when it
# isn't set (a local check). The full schema check is the loader's
# (src/config.ts, run by `pnpm snapshot`); this only needs jq, so the plan jobs need no install.
# Usage: config-env.sh [config path]. A missing file or a missing required value stops the run (P-2).
set -euo pipefail
config="${1:-dashboard.config.json}"
fail() { echo "::error file=$config::$1" >&2; exit 1; }
[ -f "$config" ] || fail "The dashboard config $config does not exist."
jq -e . "$config" > /dev/null 2>&1 || fail "$config is not valid JSON."
need() { jq -er "$1 // empty" "$config" 2> /dev/null || fail "$config is missing $1."; }
opt() { jq -r "$1 // empty" "$config"; }

# Plain assignments, so a failed `need` stops the script (set -e does not see inside a heredoc).
dashboard_branch=$(need .dashboard.branch)
dashboard_tz=$(need .dashboard.timezone)
merge_event=$(need .dashboard.mergeEvent)
app_repo=$(need .app.repo)
app_branch=$(need .app.branch)
lines="dashboard_branch=$dashboard_branch
dashboard_tz=$dashboard_tz
merge_event=$merge_event
app_repo=$app_repo
app_branch=$app_branch
progress=$(jq -r '.modules.progress == true' "$config")
demo=$(jq -r '.modules.demo == true' "$config")
glossary_repo=$(opt .glossary.mirror.repo)
glossary_path=$(opt .glossary.mirror.path)
demo_workspace=$(opt .demo.workspace)
demo_command=$(opt .demo.command)
demo_video=$(opt .demo.video)"
if [ -n "${GITHUB_OUTPUT:-}" ]; then printf '%s\n' "$lines" >> "$GITHUB_OUTPUT"; else printf '%s\n' "$lines"; fi
