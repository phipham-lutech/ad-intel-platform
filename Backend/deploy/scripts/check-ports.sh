#!/usr/bin/env bash
# Compares the host ports the stack publishes with the TCP ports already in use on this machine. Changes nothing.
# Usage: check-ports.sh [--quiet]     (run with sudo to see the names of processes owned by other users)
# --quiet leaves out the list of every port in use. Exit code: 0 all free, 1 a port is taken or could not be checked.
# Environment: ENV_FILE (default Backend/.env), COMPOSE_FILES (colon separated, default compose.prod.yml),
# NGINX_SITE (installed nginx site whose proxy_pass must match WEB_HOST_PORT).
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$DEPLOY_DIR/../.env}"
COMPOSE_FILES="${COMPOSE_FILES:-$DEPLOY_DIR/compose.prod.yml}"
NGINX_SITE="${NGINX_SITE:-/etc/nginx/sites-available/ads-analytics.lutech.vn.conf}"

fail() {
  printf 'check-ports: %s\n' "$*" >&2
  exit 1
}

QUIET=0
case "${1:-}" in
  "") ;;
  --quiet) QUIET=1 ;;
  *) fail "usage: check-ports.sh [--quiet]" ;;
esac
[ -r "$ENV_FILE" ] || fail "cannot read env file $ENV_FILE"

# Same precedence as docker compose: the shell first, then the env file.
setting() {
  if [ -n "${!1:-}" ]; then
    printf '%s' "${!1}"
    return
  fi
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 |
    sed -e 's/[[:space:]]#.*$//' -e 's/[[:space:]]*$//' -e "s/^[\"']//" -e "s/[\"']\$//"
}

# One line per listener: ADDRESS PORT PROCESS
listeners() {
  local raw
  if command -v ss >/dev/null 2>&1; then
    raw="$(ss -H -ltnp)" || return 1
    printf '%s\n' "$raw" | awk 'NF >= 4 {
      port = $4; sub(/.*:/, "", port)
      address = substr($4, 1, length($4) - length(port) - 1)
      process = "unknown"
      if (match($0, /\(\("[^"]+",pid=[0-9]+/)) {
        process = substr($0, RSTART + 3, RLENGTH - 3); sub(/",pid=/, "/", process)
      }
      print address, port, process
    }'
  elif command -v lsof >/dev/null 2>&1; then
    # lsof also exits 1 when it finds nothing.
    raw="$(lsof -nP -iTCP -sTCP:LISTEN || true)"
    printf '%s\n' "$raw" | awk '$NF == "(LISTEN)" {
      port = $(NF - 1); sub(/.*:/, "", port)
      print substr($(NF - 1), 1, length($(NF - 1)) - length(port) - 1), port, $1 "/" $2
    }'
  else
    printf 'check-ports: neither ss nor lsof is installed\n' >&2
    return 1
  fi
}

# Listeners that stop a bind on 127.0.0.1:PORT. Other addresses, such as 127.0.0.53 or [::1], do not.
blocking() {
  awk -v port="$1" '
    $2 == port && $1 ~ /^(127\.0\.0\.1|0\.0\.0\.0|\*|\[::\]|::|\[::ffff:127\.0\.0\.1\])$/ {
      print $3 " on " $1 ":" $2; exit
    }' <<<"$LISTENERS"
}

# The container that publishes PORT: NAME PROJECT. Docker may hold a port without any listener that ss can see.
container_on() {
  awk -F '|' -v port="$1" '{
    count = split($3, published, ", ")
    for (i = 1; i <= count; i++)
      if (published[i] ~ ("^(127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::\\]|::):" port "->.*tcp$")) { print $1, $2; exit }
  }' <<<"$CONTAINERS"
}

next_free() {
  local port="$1"
  while [ "$port" -lt 65535 ]; do
    port=$((port + 1))
    case " $STACK_PORTS " in *" $port "*) continue ;; esac
    if [ -z "$(blocking "$port")" ] && [ -z "$(container_on "$port")" ]; then
      printf '%s' "$port"
      return
    fi
  done
  printf 'none'
}

LISTENERS="$(listeners)" || fail "could not list the ports in use"
CONTAINERS=""
if command -v docker >/dev/null 2>&1; then
  CONTAINERS="$(docker ps --format '{{.Names}}|{{.Label "com.docker.compose.project"}}|{{.Ports}}')" ||
    fail "could not ask Docker which ports its containers publish (is it running, may this user use it?)"
fi

IFS=: read -ra FILES <<<"$COMPOSE_FILES"
PROJECT="$(setting COMPOSE_PROJECT_NAME)"
PROJECT="${PROJECT:-$(sed -n 's/^name:[[:space:]]*//p' "${FILES[@]}" | tail -n 1)}"

# Published ports are written as "127.0.0.1:${NAME:-DEFAULT}:CONTAINER_PORT"; a deploy test enforces it.
PUBLISHED="$(sed -n 's/^ *- "127\.0\.0\.1:${\([A-Z0-9_]*\):-\([0-9]*\)}:[0-9]*"$/\1 \2/p' "${FILES[@]}")"
[ -n "$PUBLISHED" ] || fail "no published port found in $COMPOSE_FILES"

STACK=""
STACK_PORTS=""
while read -r name default; do
  port="$(setting "$name")"
  port="${port:-$default}"
  if ! [[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] || [ "$port" -gt 65535 ]; then
    fail "$name is not a port number"
  fi
  case " $STACK_PORTS " in *" $port "*) fail "$name uses port $port, which this stack already publishes" ;; esac
  STACK="$STACK$name $port"$'\n'
  STACK_PORTS="$STACK_PORTS $port"
done <<<"$PUBLISHED"

if [ "$QUIET" = "0" ]; then
  echo "TCP ports in use on this machine:"
  printf '%s\n' "$LISTENERS" | sort -k2,2n -k1,1 -u | awk 'NF { printf "  %-6s %-24s %s\n", $2, $1, $3 }'
  echo
  echo "Ports of this stack:"
fi

TAKEN=0
while read -r name port; do
  [ -n "$name" ] || continue
  read -r container project <<<"$(container_on "$port")" || true
  if [ -n "$container" ] && [ "$project" = "$PROJECT" ]; then
    echo "  OK    $name=$port (already held by this stack: $container)"
    continue
  fi
  owner="$(blocking "$port")"
  if [ -n "$container" ]; then
    owner="container $container"
  fi
  if [ -z "$owner" ]; then
    echo "  OK    $name=$port (free)"
    continue
  fi
  TAKEN=1
  echo "  TAKEN $name=$port by $owner; next free port: $(next_free "$port")"
done <<<"$STACK"

WEB_PORT="$(printf '%s' "$STACK" | sed -n 's/^WEB_HOST_PORT //p')"
if [ -n "$WEB_PORT" ] && [ -r "$NGINX_SITE" ]; then
  PROXY_PORT="$(sed -n 's/^ *proxy_pass http:\/\/127\.0\.0\.1:\([0-9]*\);.*/\1/p' "$NGINX_SITE" | head -n 1)"
  if [ "$PROXY_PORT" != "$WEB_PORT" ]; then
    echo "  WARN  $NGINX_SITE proxies to port ${PROXY_PORT:-(not found)}, but WEB_HOST_PORT is $WEB_PORT"
  fi
fi

if [ "$TAKEN" = "1" ]; then
  fail "change the taken port in $ENV_FILE. For WEB_HOST_PORT, set proxy_pass in the nginx site to the same port."
fi
