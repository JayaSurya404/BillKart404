#!/usr/bin/env bash
set -euo pipefail
export GITHUB_SHA=1234567890123456789012345678901234567890
gates=(RELEASE PILOT PAYMENTS MESSAGING SECURITY RECOVERY MOBILE CAPACITY LEGAL SUPPORT)
for gate in "${gates[@]}"; do export "APPROVED_${gate}_SHA=$GITHUB_SHA"; done
bash infra/launch-check.sh
for gate in "${gates[@]}"; do
  key="APPROVED_${gate}_SHA"
  if (unset "$key"; bash infra/launch-check.sh 2>/dev/null); then exit 1; fi
  if env "$key=0000000000000000000000000000000000000000" bash infra/launch-check.sh 2>/dev/null; then exit 1; fi
done
if GITHUB_SHA='' bash infra/launch-check.sh; then exit 1; fi
# These must stop before any GitHub or cloud calls.
if GITHUB_REF=refs/heads/feature bash infra/revision-check.sh; then exit 1; fi
if GITHUB_REF=refs/heads/main GITHUB_SHA=bad bash infra/revision-check.sh; then exit 1; fi
if GITHUB_REF=refs/heads/main GITHUB_SHA=0000000000000000000000000000000000000000 bash infra/revision-check.sh; then exit 1; fi
echo "Production approval and revision checks passed"
