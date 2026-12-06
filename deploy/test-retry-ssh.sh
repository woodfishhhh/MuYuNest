#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
retry_script="$script_dir/retry-ssh.sh"
test_dir="$(mktemp -d)"
trap 'rm -rf "$test_dir"' EXIT

# 1. Succeeds immediately on first attempt.
bash "$retry_script" --attempts 3 --base-delay 0 --max-delay 0 --jitter 0 -- true

# 2. Retries transient SSH/network timeout errors and succeeds on the third attempt.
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
  echo "ssh: connect to host example.test port 22: Connection timed out" >&2
  exit 255
fi
EOF
state_file="$test_dir/count"
stderr_log="$test_dir/flaky.err"
bash "$retry_script" --attempts 4 --base-delay 0 --max-delay 0 --jitter 0 -- \
  bash "$test_dir/flaky.sh" "$state_file" 2>"$stderr_log"
test "$(cat "$state_file")" = "3"
grep -Fq 'Transient error (exit code 255); retrying in 0s (1/4)' "$stderr_log"
grep -Fq 'Transient error (exit code 255); retrying in 0s (2/4)' "$stderr_log"

# 3. Retries timeout(1) exit code 124 and preserves exit code when exhausted.
cat > "$test_dir/always-timeout.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
state_file="$1"
count=0
if [[ -f "$state_file" ]]; then
  count="$(cat "$state_file")"
fi
count=$(( count + 1 ))
printf '%s' "$count" > "$state_file"
exit 124
EOF
timeout_count="$test_dir/timeout-count"
set +e
bash "$retry_script" --attempts 2 --base-delay 0 --max-delay 0 --jitter 0 -- \
  bash "$test_dir/always-timeout.sh" "$timeout_count" 2>"$test_dir/timeout.err"
rc=$?
set -e
test "$rc" -eq 124
test "$(cat "$timeout_count")" = "2"
grep -Fq 'Command failed after 2/2 attempts (exit code 124).' "$test_dir/timeout.err"

# 4. Fails fast (zero retries) on permanent SSH auth/host-key/local errors.
for perm_msg in \
  'Permission denied (publickey).' \
  'Host key verification failed.' \
  'REMOTE HOST IDENTIFICATION HAS CHANGED!' \
  'No such file or directory' \
  'Too many authentication failures'; do
  perm_count="$test_dir/perm-count"
  rm -f "$perm_count"
  cat > "$test_dir/perm-fail.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
state_file="$1"
msg="$2"
count=0
if [[ -f "$state_file" ]]; then
  count="$(cat "$state_file")"
fi
count=$(( count + 1 ))
printf '%s' "$count" > "$state_file"
echo "$msg" >&2
exit 255
EOF
  set +e
  bash "$retry_script" --attempts 5 --base-delay 0 --max-delay 0 --jitter 0 -- \
    bash "$test_dir/perm-fail.sh" "$perm_count" "$perm_msg" 2>"$test_dir/perm.err"
  rc=$?
  set -e
  test "$rc" -eq 255
  test "$(cat "$perm_count")" = "1"
  grep -Fq 'Non-retryable failure (exit code 255); aborting without retry.' "$test_dir/perm.err"
done

# 5. Fails fast (zero retries) on permanent non-network exit codes (e.g. exit 1 / 42).
non_net_count="$test_dir/non-net-count"
set +e
bash "$retry_script" --attempts 3 --base-delay 0 --max-delay 0 --jitter 0 -- \
  bash -c 'c=$(cat "$1" 2>/dev/null || echo 0); echo $((c+1)) > "$1"; exit 42' _ "$non_net_count" 2>"$test_dir/non-net.err"
rc=$?
set -e
test "$rc" -eq 42
test "$(cat "$non_net_count")" = "1"
grep -Fq 'Non-retryable failure (exit code 42); aborting without retry.' "$test_dir/non-net.err"

# 6. Handles leading-zero integers (e.g. 08) without octal errors and clamps base_delay > max_delay on retry 1.
clamp_err="$test_dir/clamp.err"
set +e
bash "$retry_script" --attempts 2 --base-delay 08 --max-delay 01 --jitter 0 -- \
  bash -c 'echo "Connection timed out" >&2; exit 255' 2>"$clamp_err"
rc=$?
set -e
test "$rc" -eq 255
grep -Fq 'Transient error (exit code 255); retrying in 1s (1/2)' "$clamp_err"

# 7. Rejects missing command after -- and zero attempts.
if bash "$retry_script" --attempts 2 -- 2>/dev/null; then
  echo 'Missing command was accepted' >&2
  exit 1
fi
if bash "$retry_script" --attempts 0 -- true 2>/dev/null; then
  echo 'Zero attempts was accepted' >&2
  exit 1
fi

echo 'SSH retry checks passed'
