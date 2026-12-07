#!/usr/bin/env bash
# Copies the app repo's wiki bundle for one commit into wiki-bundle.json, byte for byte (#74, D-9,
# P-1), and records the commit and a checksum in wiki.source.json. The bundle is the Actions
# artifact wiki-bundle-<sha>, which the app repo's Wiki workflow finishes some seconds after a merge,
# so this waits for it (WIKI_WAIT_SECONDS, default 180).
# Usage: mirror-wiki.sh <full commit sha in the app repo>. Needs GH_TOKEN: the run's own token can
# download a public repo's artifact (checked 2026-12-07; DASHBOARD_GH_TOKEN can't).
# On any failure the existing copy is untouched and the script exits non-zero with the reason (P-2).
set -euo pipefail
fail() { echo "::error::Wiki not mirrored: $1 The previous copy is kept." >&2; exit 1; }
sha="${1:-}"
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || fail "'$sha' is not a full commit sha."
repo=$(jq -er .app.repo dashboard.config.json) || fail "dashboard.config.json has no app.repo."
branch=$(jq -er .app.branch dashboard.config.json) || fail "dashboard.config.json has no app.branch."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# A late run for an older merge must not replace a newer copy.
if [ -f wiki.source.json ]; then
  have=$(jq -r '.commit // empty' wiki.source.json)
  if [[ "$have" =~ ^[0-9a-f]{40}$ ]] && [ "$have" != "$sha" ]; then
    order=$(gh api "repos/$repo/compare/$have...$sha" --jq .status) || fail "could not tell whether ${sha:0:7} is newer than the copy we have (${have:0:7})."
    if [ "$order" = "behind" ]; then echo "Wiki already mirrors ${have:0:7}, which is newer than ${sha:0:7}."; exit 0; fi
  fi
fi

# Only an artifact from that commit on the app's own branch counts: a fork's pull request could
# upload one with the same name.
pick="[.artifacts[] | select(.expired == false and .workflow_run.head_sha == \"$sha\" and .workflow_run.head_branch == \"$branch\" and .workflow_run.head_repository_id == .workflow_run.repository_id)][0].id // empty"
end=$((SECONDS + ${WIKI_WAIT_SECONDS:-180}))
id=""
while :; do
  id=$(gh api "repos/$repo/actions/artifacts?name=wiki-bundle-$sha&per_page=100" --jq "$pick" 2> "$tmp/error") || id=""
  [[ "$id" =~ ^[0-9]+$ ]] && break
  [ "$SECONDS" -lt "$end" ] || fail "no wiki bundle for $repo@${sha:0:7} (its Wiki check may have failed, or the bundle expired). $(head -c 200 "$tmp/error")"
  sleep 5
done
gh api "repos/$repo/actions/artifacts/$id/zip" > "$tmp/bundle.zip" || fail "could not download the bundle for $repo@${sha:0:7}."
unzip -p "$tmp/bundle.zip" wiki-bundle.json > "$tmp/wiki-bundle.json" || fail "the download for $repo@${sha:0:7} holds no wiki-bundle.json."
reason=$(node --no-warnings --experimental-strip-types "$(dirname "$0")/validate-wiki.ts" "$tmp/wiki-bundle.json" "$sha" 2>&1) \
  || fail "the bundle for $repo@${sha:0:7} is not usable ($reason)."
sum=$(node -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$tmp/wiki-bundle.json")
jq -n --arg repo "$repo" --arg commit "$sha" --arg sha256 "$sum" \
  '{ _note: "Written by the wiki job in .github/workflows/snapshot.yml. Do not edit by hand.", repo: $repo, commit: $commit, sha256: $sha256 }' > "$tmp/source.json"
cp "$tmp/wiki-bundle.json" wiki-bundle.json
cp "$tmp/source.json" wiki.source.json
echo "Mirrored the wiki from $repo@$sha. $reason"
