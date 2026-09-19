#!/usr/bin/env bash
# Run a command inside the Node 24 dev container, e.g. ./dev.sh npm test
# With no arguments it opens a shell.
set -euo pipefail

cd "$(dirname "$0")"

tty_flag=()
if [ ! -t 0 ] || [ ! -t 1 ]; then
  # No terminal attached (pipes, CI, MCP stdio): keep stdin/stdout clean.
  tty_flag=(-T)
fi

if [ "$#" -eq 0 ]; then
  set -- bash
fi

exec docker compose -f compose.dev.yaml run --rm ${tty_flag[@]+"${tty_flag[@]}"} dev "$@"
