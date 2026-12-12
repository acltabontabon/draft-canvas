#!/usr/bin/env bash
# Measures the relay as a separate process under representative workloads: its resident memory and
# CPU (sampled every half second by `ps`), and what the load generator saw (throughput and latency).
#
#   relay/bench.sh [sustained-seconds]      (default 120)
#
# Builds the release binary and the load generator, runs each workload against a fresh relay on a
# loopback port, and prints a Markdown table. Numbers depend on the machine; the header says which.
set -euo pipefail
cd "$(dirname "$0")"
SUSTAINED="${1:-120}"
PORT="${BENCH_PORT:-18999}"
cargo build --release --locked --quiet
cargo build --release --locked --quiet --example load
BIN=target/release/draft-canvas-relay
LOAD=target/release/examples/load
WORK="$(mktemp -d)"
RELAY=""
trap '[ -n "$RELAY" ] && kill "$RELAY" 2>/dev/null; rm -rf "$WORK"' EXIT

cat >"$WORK/relay.toml" <<EOF
host = "127.0.0.1"
port = $PORT
allowed_origins = ["*"]
admin = "127.0.0.1:$((PORT + 1))"

[auth]
mode = "open"

[limits]
max_connections = 4096
max_pending_auth = 512
max_rooms = 1024
max_channels = 2048
channels_per_room = 16
connects_per_minute = 100000
# Every simulated person connects from 127.0.0.1: the relay must see them as one client each would be.
max_lobbies = 1024
max_lobbies_per_client = 1024
max_claims_per_client = 4096
max_channels_per_client = 2048
max_http_per_client = 4096
max_guests_per_client = 32
EOF

start_relay() {
  "$BIN" serve --config "$WORK/relay.toml" 2>"$WORK/relay.log" &
  RELAY=$!
  for _ in $(seq 50); do
    curl -fs "http://127.0.0.1:$PORT/ready" >/dev/null 2>&1 && return
    sleep 0.1
  done
  echo "relay didn't start" >&2
  exit 1
}

stop_relay() {
  kill -TERM "$RELAY" 2>/dev/null || true
  wait "$RELAY" 2>/dev/null || true
  RELAY=""
}

# Samples the relay's RSS (KiB) and CPU % until the file $1 exists; writes "max_rss avg_cpu max_cpu".
sample() {
  local done_file="$1" out="$2" max_rss=0 sum_cpu=0 max_cpu=0 n=0
  while [ ! -f "$done_file" ]; do
    read -r rss cpu < <(ps -o rss=,%cpu= -p "$RELAY" | awk '{print $1, $2}')
    [ "${rss:-0}" -gt "$max_rss" ] && max_rss=$rss
    sum_cpu=$(awk -v a="$sum_cpu" -v b="${cpu:-0}" 'BEGIN{print a+b}')
    max_cpu=$(awk -v a="$max_cpu" -v b="${cpu:-0}" 'BEGIN{print (b>a)?b:a}')
    n=$((n + 1))
    sleep 0.5
  done
  echo "$max_rss $(awk -v s="$sum_cpu" -v n="$n" 'BEGIN{printf "%.1f", (n?s/n:0)}') $max_cpu" >"$out"
}

rss_now() { ps -o rss= -p "$RELAY" | awk '{printf "%.1f", $1/1024}'; }
# What the relay still holds: open sockets, rooms (kept until idle) and channels.
held() { curl -fs "http://127.0.0.1:$((PORT + 1))/metrics" | awk '/^dcr_(connections\{|rooms |channels )/ {printf "%s=%s ", $1, $2}'; }

run() {
  local name="$1"; shift
  rm -f "$WORK/done"
  sample "$WORK/done" "$WORK/sample" &
  local sampler=$!
  local result
  result="$("$LOAD" --url "ws://127.0.0.1:$PORT" "$@" 2>&1 | tail -n 12)"
  touch "$WORK/done"
  wait "$sampler"
  read -r max_rss avg_cpu max_cpu <"$WORK/sample"
  local throughput latency
  throughput="$(grep -Eo '[0-9.]+ frames/s, [0-9.]+ MiB/s' <<<"$result" | head -1 || true)"
  latency="$(grep -Eo 'p50 [0-9.]+ ms +p90 [0-9.]+ ms +p99 [0-9.]+ ms +max [0-9.]+ ms' <<<"$result" | head -1 | tr -s ' ' || true)"
  printf '| %s | `%s` | %.1f | %s / %s | %s | %s |\n' "$name" "$*" "$(awk -v k="$max_rss" 'BEGIN{print k/1024}')" "$avg_cpu" "$max_cpu" "${throughput:-–}" "${latency:-–}"
  echo "$result" >>"$WORK/load.log"
}

echo "Machine: $(sysctl -n machdep.cpu.brand_string 2>/dev/null || uname -m), $(getconf _NPROCESSORS_ONLN) cores; relay $("$BIN" --version)"
echo
start_relay
sleep 2
echo "Idle after start: $(rss_now) MiB RSS"
echo
echo "| Workload | Load | Peak RSS (MiB) | CPU avg / peak (%) | Throughput | Relay latency |"
echo "| --- | --- | --- | --- | --- | --- |"
run "One room" --rooms 1 --participants 3 --rate 20 --size 2048 --duration 15
run "100 rooms" --rooms 100 --participants 3 --rate 10 --size 1024 --duration 20
run "High-frequency edits" --rooms 10 --participants 4 --rate 60 --size 512 --duration 15
run "Large frames" --rooms 5 --participants 2 --rate 5 --size 65536 --duration 15
# Longer than the relay's 30 s stall rule, so stopped readers are closed during the run.
run "Slow consumers" --rooms 10 --participants 3 --rate 20 --size 4096 --slow 10 --duration 40
run "Reconnect storm" --rooms 10 --participants 2 --rate 10 --size 1024 --storm 200 --duration 15
sleep 10
echo
echo "10 s after the runs above: $(rss_now) MiB RSS; $(held)"
echo
echo "| Workload | Load | Peak RSS (MiB) | CPU avg / peak (%) | Throughput | Relay latency |"
echo "| --- | --- | --- | --- | --- | --- |"
run "Sustained (${SUSTAINED} s)" --rooms 50 --participants 3 --rate 10 --size 2048 --duration "$SUSTAINED"
sleep 10
echo
echo "10 s after the sustained run: $(rss_now) MiB RSS; $(held)"
stop_relay
