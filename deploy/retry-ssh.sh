#!/usr/bin/env bash
set -euo pipefail

# Retry transient SSH/rsync failures with exponential backoff and random jitter
# so cross-border port-22 drops or Fail2ban/rate-limit windows can recover
# without rapid back-to-back connection bursts.

usage() {
  cat >&2 <<'EOF'
Usage: retry-ssh.sh [--attempts N] [--base-delay S] [--max-delay S] [--jitter S] -- <command...>
EOF
  exit 2
}

attempts=6
base_delay=15
max_delay=180
jitter=10

while [[ $# -gt 0 ]]; do
  case "$1" in
    --attempts)
      [[ $# -ge 2 ]] || usage
      attempts="$2"
      shift 2
      ;;
    --base-delay)
      [[ $# -ge 2 ]] || usage
      base_delay="$2"
      shift 2
      ;;
    --max-delay)
      [[ $# -ge 2 ]] || usage
      max_delay="$2"
      shift 2
      ;;
    --jitter)
      [[ $# -ge 2 ]] || usage
      jitter="$2"
      shift 2
      ;;
    --)
      shift
      break
      ;;
    -h|--help)
      usage
      ;;
    *)
      usage
      ;;
  esac
done

[[ $# -gt 0 ]] || usage
[[ "$attempts" =~ ^[1-9][0-9]*$ ]] || usage
[[ "$base_delay" =~ ^[0-9]+$ ]] || usage
[[ "$max_delay" =~ ^[0-9]+$ ]] || usage
[[ "$jitter" =~ ^[0-9]+$ ]] || usage

attempt=1
delay="$base_delay"

while true; do
  if "$@"; then
    exit 0
  else
    exit_code=$?
  fi

  if (( attempt >= attempts )); then
    echo "Command failed after ${attempt}/${attempts} attempts (exit code ${exit_code})." >&2
    exit "$exit_code"
  fi

  jitter_offset=0
  if (( jitter > 0 )); then
    jitter_offset=$(( RANDOM % (jitter + 1) ))
  fi
  wait_seconds=$(( delay + jitter_offset ))

  echo "Command failed with exit code ${exit_code}; retrying in ${wait_seconds}s (${attempt}/${attempts})" >&2
  sleep "$wait_seconds"

  attempt=$(( attempt + 1 ))
  delay=$(( delay * 2 ))
  if (( delay > max_delay )); then
    delay="$max_delay"
  fi
done
