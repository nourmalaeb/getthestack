#!/usr/bin/env bash
# report-failure.sh TITLE OUTPUT
# Reports a failed check as an issue named TITLE, or as a comment on it if it's
# already open. OUTPUT is a file with what Vitest printed.
set -euo pipefail

title=$1
run="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
failed=$(grep -E '^ *FAIL ' "$2" | sort -u | head -50 || true)

body=$(printf 'The check failed: %s\n\n```\n%s\n```\n' "$run" "${failed:-No test failed: see the log.}")

open=$(gh issue list --state open --limit 200 --json number,title |
  jq -r --arg title "$title" 'map(select(.title == $title)) | .[0].number // empty')

if [ -n "$open" ]; then
  gh issue comment "$open" --body "$body"
else
  gh issue create --title "$title" --body "$body"
fi
