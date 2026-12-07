#!/usr/bin/env bash
# Waits for a pushed commit's CI run and its Railway deploy, then exits:
#   0 CI passed and the deploy succeeded; 1 something failed; 2 gave up (timed out or couldn't find it).
# Usage: scripts/watch-staging.sh [commit] [environment]   (defaults: HEAD, staging)
# Every step has a deadline and every external command a time limit, so it never hangs; it prints one line per
# change, and the reason whenever it stops.
set -uo pipefail

SHA=$(git rev-parse "${1:-HEAD}") || exit 2
ENV=${2:-staging}
BRANCH=$([ "$ENV" = production ] && echo main || echo "$ENV")
RAILWAY=${RAILWAY:-$HOME/.railway/bin/railway}
SERVICE=runpbe
CI_FIND_SECONDS=180   # for GitHub to create the CI run
CI_SECONDS=1200       # for CI to finish
DEPLOY_SECONDS=900    # for Railway to build and deploy

# Runs a command, killed after $1 seconds (macOS has no `timeout`).
limit() {
  local seconds=$1
  shift
  perl -e 'alarm shift; exec @ARGV or die' "$seconds" "$@"
}

say() { echo "$(date +%H:%M:%S) $*"; }

short=${SHA:0:7}
say "watching $short on $ENV"

# 1. CI: find the run for this exact commit (full SHA), then poll it.
deadline=$((SECONDS + CI_FIND_SECONDS))
run_id=''
while [ -z "$run_id" ]; do
  run_id=$(limit 30 gh run list --branch "$BRANCH" --commit "$SHA" --workflow CI --limit 1 \
    --json databaseId --jq '.[0].databaseId // empty' 2>/dev/null)
  [ -n "$run_id" ] && break
  if [ $SECONDS -ge $deadline ]; then
    say "gave up: no CI run for $short after ${CI_FIND_SECONDS}s"
    exit 2
  fi
  sleep 10
done

say "CI run $run_id"
deadline=$((SECONDS + CI_SECONDS))
last=''
while :; do
  state=$(limit 30 gh run view "$run_id" --json status,conclusion --jq '"\(.status) \(.conclusion)"' 2>/dev/null)
  [ "$state" != "$last" ] && [ -n "$state" ] && say "CI: $state" && last=$state
  case "$state" in
    'completed success') break ;;
    completed*)
      limit 30 gh run view "$run_id" --json jobs --jq '.jobs[] | "  \(.name): \(.conclusion)"' 2>/dev/null
      say "failed: CI $state"
      exit 1
      ;;
  esac
  if [ $SECONDS -ge $deadline ]; then
    say "gave up: CI still '$state' after ${CI_SECONDS}s"
    exit 2
  fi
  sleep 15
done

# 2. Railway: the deployment for this commit on the service, until it settles.
deadline=$((SECONDS + DEPLOY_SECONDS))
last=''
while :; do
  json=$(limit 30 "$RAILWAY" deployment list -e "$ENV" -s "$SERVICE" --json 2>/dev/null)

  if ! echo "$json" | jq -e 'type == "array"' >/dev/null 2>&1; then
    status="(railway answered: $(echo "$json" | head -c 120))"
  else
    # SKIPPED carries Railway's reason, e.g. "CI check suite failed": Railway judges a push by its first CI attempt,
    # so re-running a failed job doesn't deploy it (the next push does).
    status=$(echo "$json" | jq -r --arg sha "$SHA" '[.[] | select(.meta.commitHash == $sha)][0]
      | if . == null then "not listed yet"
        elif .meta.skippedReason then "\(.status) (\(.meta.skippedReason))"
        else .status end')
  fi

  [ "$status" != "$last" ] && say "deploy: $status" && last=$status

  case "$status" in
    SUCCESS*)
      say "done: $short is live on $ENV"
      exit 0
      ;;
    FAILED* | CRASHED* | REMOVED* | SKIPPED*)
      say "failed: deploy $status"
      exit 1
      ;;
  esac
  if [ $SECONDS -ge $deadline ]; then
    say "gave up: deploy still '$status' after ${DEPLOY_SECONDS}s"
    exit 2
  fi
  sleep 15
done
