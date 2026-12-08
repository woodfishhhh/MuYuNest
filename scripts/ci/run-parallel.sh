#!/usr/bin/env bash
set -euo pipefail

# Run multiple labeled commands in parallel without interleaving their output.
# Usage: bash scripts/ci/run-parallel.sh "Label A::cmd a" "Label B::cmd b"

if [[ $# -eq 0 ]]; then
  echo "Usage: run-parallel.sh \"Label::command\" ..." >&2
  exit 2
fi

log_dir="$(mktemp -d "${RUNNER_TEMP:-/tmp}/ci-parallel.XXXXXX")"
cleanup() {
  rm -rf -- "$log_dir"
}
trap cleanup EXIT

labels=()
pids=()
logs=()
start_times=()

idx=0
for spec in "$@"; do
  if [[ "$spec" != *"::"* ]]; then
    echo "Invalid task spec (expected Label::command): $spec" >&2
    exit 2
  fi
  label="${spec%%::*}"
  cmd="${spec#*::}"
  log_file="$log_dir/task-${idx}.log"

  labels+=("$label")
  logs+=("$log_file")
  start_times+=("$SECONDS")

  (
    set -euo pipefail
    bash -euo pipefail -c "$cmd"
  ) >"$log_file" 2>&1 &
  pids+=("$!")
  idx=$((idx + 1))
done

failed=0
for i in "${!pids[@]}"; do
  status=0
  if wait "${pids[$i]}"; then
    status=0
  else
    status=$?
    failed=1
  fi
  elapsed=$((SECONDS - start_times[$i]))
  if [[ $status -eq 0 ]]; then
    echo "::group::[PASS] ${labels[$i]} (${elapsed}s)"
  else
    echo "::group::[FAIL exit=${status}] ${labels[$i]} (${elapsed}s)"
  fi
  cat "${logs[$i]}"
  echo "::endgroup::"
done

exit "$failed"
