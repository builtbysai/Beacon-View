#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
case "${1:-}" in
  beacon-backup.service|beacon-backup-check.service) ;;
  *) exit 64 ;;
esac
dir=${STATE_DIRECTORY:?systemd state directory required}
temp=$(mktemp "$dir/.success.XXXXXX")
trap 'rm -f -- "$temp"' EXIT
date +%s >"$temp"
mv -f -- "$temp" "$dir/$1.success"
