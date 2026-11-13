#!/usr/bin/env bash
set -euo pipefail

PATTERNS_B64="ZWN1dFwuZWR1fHN1ZWV4aW58YXVndXN0ZHFlfGF1Z3VzdGxpZXNAfDE1Nzc5MDUxNjIxfDM3MjU0MTQzMDE3fGRxZTM1NTc5NzQ5Mzk="
PATTERNS=$(printf '%s' "$PATTERNS_B64" | base64 -d)

if git grep -n -I -i -E "$PATTERNS" -- . ':!pnpm-lock.yaml'; then
  echo "ERROR: personal info pattern matched above" >&2
  exit 1
fi
