#!/usr/bin/env bash
# CI check (#21, P-1): glossary.json must be the app repo's glossary (dashboard.config.json
# glossary.mirror), byte for byte, at the commit glossary.source.json names. A hand edit here fails:
# the wording is changed in the app repo. A config without a glossary (no progress section) skips.
set -euo pipefail
fail() { echo "::error file=glossary.json::$1" >&2; exit 1; }
[ -f dashboard.config.json ] || fail "dashboard.config.json is missing, so the glossary source isn't known."
want_repo=$(jq -r '.glossary.mirror.repo // empty' dashboard.config.json)
want_path=$(jq -r '.glossary.mirror.path // empty' dashboard.config.json)
if [ -z "$want_repo" ]; then echo "No glossary.mirror in dashboard.config.json: nothing to check."; exit 0; fi
[ -f glossary.source.json ] || fail "glossary.source.json is missing, so glossary.json can't be checked against $want_repo."
repo=$(jq -r '.repo // empty' glossary.source.json)
path=$(jq -r '.path // empty' glossary.source.json)
sha=$(jq -r '.commit // empty' glossary.source.json)
[[ "$repo" == "$want_repo" && "$path" == "$want_path" && "$sha" =~ ^[0-9a-f]{40}$ ]] \
  || fail "glossary.source.json doesn't name $want_repo's $want_path at a full commit sha."
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
curl -fsS --retry 3 --max-time 30 -o "$tmp" "https://raw.githubusercontent.com/$repo/$sha/$path" \
  || fail "Could not fetch $path at $repo@$sha to compare (network or a commit that doesn't exist)."
cmp -s "$tmp" glossary.json \
  || fail "glossary.json is mirrored from $repo; change it there ($path). It differs from $repo@${sha:0:7}."
echo "glossary.json matches $repo@${sha:0:7} $path."
