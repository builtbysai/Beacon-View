#!/usr/bin/env bash
set -Eeuo pipefail

# Everything that fails together is one incident with one email: at once, again when another check joins, once a day while
# it lasts, and once when every check passes again. An email that could not be sent is tried again on the next run.
#
#   MONITOR_SIMULATE="<names>"  check nothing: only these fail ("none" for no failure). Needs MONITOR_STATE_DIR.
#   MONITOR_STATE_DIR=<dir>     keep state there instead
#   MONITOR_OUTBOX=<dir>        write each email there instead of sending it
#   MONITOR_NOW=<seconds>       pretend it is this time
readonly state_dir=${MONITOR_STATE_DIR:-/var/lib/beacon-monitor}
readonly incident="$state_dir/incident"
readonly outbox=${MONITOR_OUTBOX:-}
readonly simulate=${MONITOR_SIMULATE:-}
readonly python=${MONITOR_PYTHON:-python3}
script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
readonly script_dir
# The units run this script from the release the timers were installed from;
# point /opt/beacon/current (a symlink to the deployed release) so nothing runs older code.
readonly app_dir=/opt/beacon/current/infrastructure/cloud
readonly daily_backup_max_age_seconds=$((30 * 60 * 60))
readonly weekly_backup_check_max_age_seconds=$((9 * 24 * 60 * 60))
# A standing problem is reported again after this many minutes (V68).
readonly alert_repeat_seconds=$((24 * 60 * 60))

if [[ -n "$simulate" && -z "${MONITOR_STATE_DIR:-}" ]]; then
  echo 'MONITOR_SIMULATE needs its own MONITOR_STATE_DIR' >&2
  exit 2
fi
mkdir -p "$state_dir"
chmod 700 "$state_dir"

readable() { LC_ALL=C date -u -d "@$1" '+%B %-d, %-I:%M %p UTC'; }

send_email() { # subject, tone, title, body
  local from to payload
  if [[ -n "$outbox" ]]; then
    from='Beacon View <fixture@example.test>'
    to='owner@example.test'
  else
    from=${RESEND_FROM:?RESEND_FROM is required}
    to=${ALERT_EMAIL_TO:?ALERT_EMAIL_TO is required}
  fi
  payload=$("$python" "$script_dir/render-alert.py" "$from" "$to" "$1" "$2" "$3" \
    "https://${BEACON_DOMAIN:-example.test}/icons/icon-192.png" <<<"$4") || return 1
  if [[ -n "$outbox" ]]; then
    printf '%s' "$payload" >"$outbox/$(printf '%03d' "$(find "$outbox" -type f | wc -l)").json"
    return
  fi
  curl --fail --silent --show-error --max-time 20 \
    --request POST 'https://api.resend.com/emails' \
    --header "Authorization: Bearer ${RESEND_API_KEY:?RESEND_API_KEY is required}" \
    --header 'Content-Type: application/json' \
    --data-binary "$payload" >/dev/null
}

backup_job_failure() {
  local unit="$1"
  local label="$2"
  local max_age_seconds="$3"
  local timer="${unit%.service}.timer"
  local result='' completed_at='' started_at='' state='' substate='' now enabled_state
  local props key value active_since active_epoch started_epoch completed_epoch=0 saved=0
  local marker="/var/lib/beacon-backup-health/$unit.success"
  local max_run=3600
  if [[ "$unit" == beacon-backup-check.service ]]; then max_run=14400; fi

  # A timer that is not enabled never runs the backup, so "no failure recorded"
  # must not read as healthy.
  enabled_state=$(systemctl is-enabled "$timer" 2>/dev/null || true)
  if [[ "$enabled_state" != 'enabled' ]]; then
    printf '%s is not scheduled (%s is %s).' "$label" "$timer" "${enabled_state:-unknown}"
    return
  fi

  if ! systemctl is-active --quiet "$timer"; then
    printf '%s timer is enabled but inactive.' "$label"
    return
  fi

  # A new invocation clears ExecMainExitTimestamp. Read service fields in
  # one call and use the prior verified completion across starts and reboots.
  if ! props=$(systemctl show "$unit" --property=ActiveState,SubState,Result,ExecMainStartTimestamp,ExecMainExitTimestamp); then
    printf 'Could not inspect %s.' "$label"
    return
  fi
  while IFS='=' read -r key value; do
    case "$key" in
      ActiveState) state=$value ;;
      SubState) substate=$value ;;
      Result) result=$value ;;
      ExecMainStartTimestamp) started_at=$value ;;
      ExecMainExitTimestamp) completed_at=$value ;;
    esac
  done <<< "$props"
  if [[ "$result" != success || "$state" == failed ]]; then
    printf '%s last finished with result %s.' "$label" "${result:-unknown}"
    return
  fi
  now=$(date +%s)
  if [[ -f "$marker" ]]; then
    if ! saved=$(cat "$marker") || [[ ! "$saved" =~ ^[1-9][0-9]{8,10}$ ]] || ((saved>now)); then
      printf 'Could not validate saved completion time for %s.' "$label"
      return
    fi
  fi
  if [[ "$state" == activating || "$substate" == running || "$substate" == start || "$substate" == start-post ]]; then
    if [[ -z "$started_at" ]] || ! started_epoch=$(date --date="$started_at" +%s) || ((started_epoch>now)); then
      printf 'Could not determine the start time for %s.' "$label"
    elif ((saved>0 && now-saved>max_age_seconds)); then
      printf '%s has not completed successfully within its expected window.' "$label"
    elif ((now-started_epoch>max_run)); then
      printf '%s is still running beyond its expected duration.' "$label"
    fi
    return 0
  fi
  if [[ "$state" != inactive || "$substate" != dead ]]; then
    printf 'Could not confirm the service state for %s.' "$label"
    return
  fi
  if [[ -n "$completed_at" ]]; then
    if ! completed_epoch=$(date --date="$completed_at" +%s) || ((completed_epoch>now || completed_epoch<=0)); then
      printf 'Could not read the last completion time for %s.' "$label"
      return
    fi
  fi
  if ((completed_epoch>0 || saved>0)); then
    if ((now-completed_epoch>max_age_seconds && now-saved>max_age_seconds)); then
      printf '%s has not completed successfully within its expected window.' "$label"
    fi
    return 0
  fi
  active_since=$(systemctl show "$timer" --property=ActiveEnterTimestamp --value) || active_since=''
  if [[ -z "$active_since" ]] || ! active_epoch=$(date --date="$active_since" +%s) || ((active_epoch>now)); then
    printf 'Could not verify the timer start for %s.' "$label"
  elif ((now-active_epoch>max_age_seconds)); then
    printf '%s has never completed since its timer was enabled.' "$label"
  fi
  return 0
}

declare -A problem=() # name -> what to say, only for failing checks
names=()

record() { # name, what to say when it fails (empty: it passes)
  names+=("$1")
  if [[ -n "$2" ]]; then problem[$1]="$2"; fi
}

if [[ -n "$simulate" ]]; then
  for name in site backend database relay web backup backup-check; do
    message=''
    case " $simulate " in *" $name "*) message="The $name check failed." ;; esac
    record "$name" "$message"
  done
else
  message=''
  curl --fail --silent --show-error --max-time 15 https://"${BEACON_DOMAIN:?BEACON_DOMAIN is required}"/ready >/dev/null ||
    message='The public Beacon readiness endpoint did not respond successfully.'
  record site "$message"
  running=$(cd "$app_dir" && docker compose --env-file /etc/beacon/production.env ps --status running --services) || running=''
  container() { # name, service, what to say
    if grep --quiet --line-regexp --fixed-strings "$2" <<<"$running"; then record "$1" ''; else record "$1" "$3"; fi
  }
  container backend backend 'The Beacon backend container is not running.'
  container database postgres 'The Beacon PostgreSQL container is not running.'
  container relay coturn 'The Beacon TURN relay container is not running.'
  container web web 'The Beacon web container is not running.'
  record backup "$(backup_job_failure beacon-backup.service 'The daily Beacon backup' "$daily_backup_max_age_seconds")"
  record backup-check "$(backup_job_failure beacon-backup-check.service 'The weekly Beacon backup integrity check' "$weekly_backup_check_max_age_seconds")"
fi

now=${MONITOR_NOW:-$(date +%s)}
since=0
told=0
named=''
if [[ -f "$incident" ]]; then read -r since told named <"$incident" || true; fi
# The marker of the release before this one: that problem was reported, so its end is worth an email too.
if [[ -f "$state_dir/alert-sent" ]]; then
  if ((since == 0)); then
    since=$(date --reference="$state_dir/alert-sent" +%s)
    told=$since
    echo "$since $told $named" >"$incident"
  fi
  rm -f "$state_dir/alert-sent"
fi

if ((${#problem[@]} > 0)); then
  ((since > 0)) || since=$now
  body=''
  passing=()
  joined=0
  for name in "${names[@]}"; do
    if [[ -z "${problem[$name]:-}" ]]; then
      passing+=("$name")
      continue
    fi
    if [[ -z "$simulate" ]]; then logger --tag beacon-monitor -- "${problem[$name]}"; fi
    body+="${problem[$name]}"$'\n'
    case " $named " in *" $name "*) ;; *) joined=1 ;; esac
  done
  if ((joined == 1 || now - told >= alert_repeat_seconds)); then
    count=${#problem[@]}
    if ((count == 1)); then say='1 server check is failing'; else say="$count server checks are failing"; fi
    body+="Since $(readable "$since")"$'\n'
    if ((${#passing[@]} > 0)); then body+="Passing: $(printf '%s, ' "${passing[@]}" | sed 's/, $//')"$'\n'; fi
    if send_email "Beacon View server: $say" alert "$say." "$body
You get another email if something else fails, one a day while this lasts, and one when everything passes again."; then
      told=$now
      for name in "${names[@]}"; do
        if [[ -n "${problem[$name]:-}" && " $named " != *" $name "* ]]; then named="${named:+$named }$name"; fi
      done
    fi
  fi
  echo "$since $told $named" >"$incident"
  exit 1
fi

if [[ -f "$incident" ]]; then
  if ((told > 0)); then
    minutes=$(((now - since) / 60))
    if ((minutes < 120)); then lasted="$minutes minutes"; else lasted="$((minutes / 60)) hours"; fi
    send_email 'Beacon View server: back to normal' go 'The server is back to normal.' "Every check passes since $(readable "$now").
It lasted $lasted.

There is nothing to do."
  fi
  rm -f "$incident"
fi

if [[ -z "$simulate" ]]; then logger --tag beacon-monitor -- 'Beacon public readiness and required services are healthy.'; fi
