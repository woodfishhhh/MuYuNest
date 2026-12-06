#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
retry_script="$script_dir/retry-ssh.sh"
test_dir="$(mktemp -d)"
trap 'rm -rf "$test_dir"' EXIT

# 1. Succeeds immediately on first attempt.
bash "$retry_script" --attempts 3 --base-delay 0 --max-delay 0 --jitter 0 -- true

# 2. Retries transient failures and succeeds on the third attempt.
cat > "$test_dir/flaky.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
state_file="$1"
count=0
if [[ -f "$state_file" ]]; then
  count="$(cat "$state_file")"
fi
count=$(( count + 1 ))
printf '%s' "$count" > "$state_file"
if (( count < 3 )); then
  exit 255
fi
EOF
state_file="$test_dir/count"
stderr_log="$test_dir/flaky.err"
bash "$retry_script" --attempts 4 --base-delay 0 --max-delay 0 --jitter 0 -- \
  bash "$test_dir/flaky.sh" "$state_file" 2>"$stderr_log"
test "$(cat "$state_file")" = "3"
grep -Fq 'retrying in 0s (1/4)' "$stderr_log"
grep -Fq 'retrying in 0s (2/4)' "$stderr_log"

# 3. Exhausts attempts and preserves the underlying non-zero exit code.
set +e
bash "$retry_script" --attempts 2 --base-delay 0 --max-delay 0 --jitter 0 -- \
  bash -c 'exit 42' 2>"$test_dir/fail.err"
rc=$?
set -e
test "$rc" -eq 42
grep -Fq 'Command failed after 2/2 attempts (exit code 42).' "$test_dir/fail.err"

# 4. Rejects missing command after --.
if bash "$retry_script" --attempts 2 -- 2>/dev/null; then
  echo 'Missing command was accepted' >&2
  exit 1
fi

echo 'SSH retry checks passed'
