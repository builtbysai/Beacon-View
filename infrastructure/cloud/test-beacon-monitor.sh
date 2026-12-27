#!/usr/bin/env bash
set -Eeuo pipefail

monitor_script="${1:-infrastructure/cloud/beacon-monitor.sh}"

bash -n "$monitor_script"
grep --quiet --fixed-strings 'beacon-backup.service' "$monitor_script"
grep --quiet --fixed-strings 'beacon-backup-check.service' "$monitor_script"
grep --quiet --fixed-strings 'coturn' "$monitor_script"
grep --quiet --fixed-strings 'daily_backup_max_age_seconds' "$monitor_script"
grep --quiet --fixed-strings 'weekly_backup_check_max_age_seconds' "$monitor_script"
grep --quiet --fixed-strings '/ready' "$monitor_script"
# A backup timer that is disabled must be reported, not read as healthy (V68).
grep --quiet --fixed-strings 'systemctl is-enabled "$timer"' "$monitor_script"
grep --quiet --fixed-strings 'has never completed since its timer was enabled' "$monitor_script"
grep --quiet --fixed-strings 'web container is not running' "$monitor_script"

# Checks that fail together are one incident: told at once, again when another joins, once a day, and once when over.
python=python3
"$python" -c '' 2>/dev/null || python=python
work=$(mktemp -d)
trap 'rm -r "$work"' EXIT
mkdir "$work/state" "$work/outbox"
now=1798300000
run() { # failing checks, expected emails so far, python
  local status=0 expected=1 count
  if [[ "$1" == none ]]; then expected=0; fi
  MONITOR_SIMULATE="$1" MONITOR_STATE_DIR="$work/state" MONITOR_OUTBOX="$work/outbox" MONITOR_NOW=$now \
    MONITOR_PYTHON="${3:-$python}" bash "$monitor_script" 2>/dev/null || status=$?
  count=$(find "$work/outbox" -type f | wc -l)
  if ((status != expected && status != 127 || count != $2)); then
    echo "Monitor: '$1' gave status $status and $count emails, expected $expected and $2." >&2
    exit 1
  fi
  now=$((now + 300))
}
run none 0
run 'site backend' 0 no-such-program # could not be sent
run 'site backend' 1                 # so tried again, one email for both
run 'site backend' 1
run 'site backup' 2 # another check joined
run site 2          # partly better is not news
now=$((now + 86400))
run site 3 # once a day
run none 4
run none 4
grep --quiet '2 server checks are failing' "$work/outbox/000.json"
grep --quiet 'It lasted 24 hours' "$work/outbox/003.json"

# Text in an email cannot become markup or break the request.
printf 'Host "a" <b>\\ & c' |
  "$python" "$(dirname "$monitor_script")/render-alert.py" 'A "B" <a@example.test>' o@example.test s alert 'T <i>' https://example.test/l.png |
  "$python" -c 'import json, sys
mail = json.load(sys.stdin)
assert "Host \"a\" <b>\\ & c" in mail["text"], mail["text"]
assert "&lt;b&gt;" in mail["html"] and "<b>" not in mail["html"] and "T &lt;i&gt;" in mail["html"]'

echo 'Beacon monitor checks passed.'
