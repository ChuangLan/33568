#!/usr/bin/env bash
# Builds the checked-out version and switches to it without interrupting a game.
#
#   scripts/deploy.sh         build, then switch as soon as no game is running
#   scripts/deploy.sh --now   build and switch at once; running games are lost
#
# The old container keeps running from its own image while the new image is built. If a game is
# running after the build, a background process keeps checking and switches once it has ended.
# Progress: .deploy/deploy.log

set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

STATE_DIR=.deploy
CHECK_INTERVAL_SEC="${CHECK_INTERVAL_SEC:-10}"
# Without an answer this many times in a row, no game can be running on the old server either
MAX_UNREACHABLE=5

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }

switch_version() {
  docker compose up -d --no-build || return 1
  rm -f "$STATE_DIR/pending"
  docker image prune -f >/dev/null || true
  log "switched to the new version"
}

# Exit codes: 0 = ready to switch, 10 = wait, anything else = the server does not answer
ask_server() {
  if [[ -z "$(docker compose ps --status running -q app)" ]]; then
    echo "server is not running"
    return 0
  fi
  docker compose exec -T app node --input-type=module - < scripts/prepare-update.mjs
}

wait_and_switch() {
  local token="$1" unreachable=0 last_answer="" answer code
  while true; do
    flock 9
    if [[ "$(cat "$STATE_DIR/pending" 2>/dev/null)" != "$token" ]]; then
      log "a newer deploy took over"
      return 0
    fi

    code=0
    answer="$(ask_server 2>&1)" || code=$?
    if [[ "$answer" != "$last_answer" ]]; then
      log "$answer"
      last_answer="$answer"
    fi

    case "$code" in
      0) unreachable=0; switch_version && return 0; log "switch failed, trying again" ;;
      10) unreachable=0 ;;
      *) unreachable=$((unreachable + 1)) ;;
    esac
    if (( unreachable >= MAX_UNREACHABLE )); then
      switch_version && return 0
      log "switch failed, trying again"
    fi

    flock -u 9
    sleep "$CHECK_INTERVAL_SEC"
  done
}

main() {
  mkdir -p "$STATE_DIR"
  # One build or switch at a time
  exec 9>"$STATE_DIR/lock"

  if [[ "${1:-}" == "--wait" ]]; then
    wait_and_switch "$2"
    return
  fi

  flock 9
  docker compose build

  if [[ "${1:-}" == "--now" ]]; then
    switch_version
    return
  fi

  # Replaces the token of an earlier deploy that is still waiting, which makes that one stop
  local token
  token="$(date +%s)-$$"
  echo "$token" > "$STATE_DIR/pending"

  local answer code=0
  answer="$(ask_server 2>&1)" || code=$?
  log "$answer"
  if (( code == 0 )); then
    switch_version
    return
  fi

  setsid nohup bash scripts/deploy.sh --wait "$token" >> "$STATE_DIR/deploy.log" 2>&1 < /dev/null 9>&- &
  log "the new version is built and will start when no game is running"
}

main "$@"
exit
