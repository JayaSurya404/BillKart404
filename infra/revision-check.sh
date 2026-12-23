#!/usr/bin/env bash
# Check again after each protected environment review, before assuming a role.
set -euo pipefail
[[ ${GITHUB_REF:-} == refs/heads/main && ${GITHUB_SHA:-} =~ ^[0-9a-f]{40}$ ]]
[[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
main=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq '.object.sha')
if [[ "$main" != "$GITHUB_SHA" ]]; then
  echo "Main changed during review. Recheck the release candidate." >&2
  exit 1
fi
result=$(gh run list --workflow ci.yml --commit "$GITHUB_SHA" --branch main --event push --limit 1 --json conclusion --jq '.[0].conclusion')
if [[ "$result" != success ]]; then
  echo "Successful main push CI is required for this revision." >&2
  exit 1
fi
