#!/usr/bin/env bash
# Environment reviewers attest to evidence for exactly this main commit.
set -euo pipefail
[[ ${GITHUB_SHA:-} =~ ^[0-9a-f]{40}$ ]] || exit 1
blocked=0
for gate in RELEASE PILOT PAYMENTS MESSAGING SECURITY RECOVERY MOBILE CAPACITY LEGAL SUPPORT; do
  key="APPROVED_${gate}_SHA"
  if [[ "${!key:-}" != "$GITHUB_SHA" ]]; then
    echo "Missing or stale approval: $key" >&2
    blocked=1
  fi
done
exit "$blocked"
