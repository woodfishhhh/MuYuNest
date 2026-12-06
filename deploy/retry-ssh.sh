#!/usr/bin/env bash
set -euo pipefail

# Retry transient SSH/rsync network and timeout failures with exponential backoff
# and random jitter, while failing fast on permanent auth, host-key, or local
# errors so we do not trigger VPS Fail2ban bans.

usage() {
  cat >&2 <<'EOF'
Usage: retry-ssh.sh [--attempts N] [--base-delay S] [--max-delay S] [--jitter S] -- <command...>
EOF
  exit 2
}

is_permanent_stderr() {
  local file="$1"
  grep -qiE \
    'Permission denied|Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED|No such file or directory|Too many authentication failures|invalid format|Name or service not known|nodename nor servname provided|Authentication failed' \
    "$file"
}

is_transient_stderr() {
  local file="$1"
  grep -qiE \
    'Connection timed out|Connection refused|Connection reset|Broken pipe|Network is unreachable|No route to host|Temporary failure|Could not resolve|kex_exchange_identification|Operation timed out|unexpectedly closed|Connection closed|io timeout|timeout in data send/receive|not responding' \
    "$file"
}

should_retry() {
  local code="$1"
  local file="$2"

  if is_permanent_stderr "$file"; then
    return 1
  fi

  case "$code" in
    124)
      return 0
      ;;
    10|12|30|35|255)
      is_transient_stderr "$file"
      return $?
      ;;
    *)
      return 1
      ;;
  esac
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
[[ "$attempts" =~ ^[0-9]+$ ]] || usage
[[ "$base_delay" =~ ^[0-9]+$ ]] || usage
[[ "$max_delay" =~ ^[0-9]+$ ]] || usage
[[ "$jitter" =~ ^[0-9]+$ ]] || usage

# Force base-10 arithmetic so leading zeros (e.g. 08) never trigger octal errors.
attempts=$(( 10#$attempts ))
base_delay=$(( 10#$base_delay ))
max_delay=$(( 10#$max_delay ))
jitter=$(( 10#$jitter ))

(( attempts >= 1 )) || usage

err_file="$(mktemp)"
trap 'rm -f -- "$err_file"' EXIT

attempt=1
delay=$(( base_delay > max_delay ? max_delay : base_delay ))

while true; do
  : > "$err_file"
  if "$@" 2>"$err_file"; then
    if [[ -s "$err_file" ]]; then
      cat "$err_file" >&2
    fi
    exit 0
  else
    exit_code=$?
  fi

  if [[ -s "$err_file" ]]; then
    cat "$err_file" >&2
  fi

  if ! should_retry "$exit_code" "$err_file"; then
    echo "Non-retryable failure (exit code ${exit_code}); aborting without retry." >&2
    exit "$exit_code"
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

  echo "Transient error (exit code ${exit_code}); retrying in ${wait_seconds}s (${attempt}/${attempts})" >&2
  sleep "$wait_seconds"

  attempt=$(( attempt + 1 ))
  delay=$(( delay * 2 ))
  if (( delay > max_delay )); then
    delay="$max_delay"
  fi
done
