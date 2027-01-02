#!/usr/bin/env bash
# Stage only the original public Vite assets from one or two verified recent images.
# Never copy /srv as a whole, HTML, service workers, data mounts, or prior compatibility sets.
set -Eeuo pipefail
[[ $# -ge 2 && $# -le 3 ]]
dest=$(realpath -e "$1"); shift
[[ "$dest" =~ ^/opt/beacon/releases/web-[0-9a-f]{40}/infrastructure/cloud/compat-assets$ ]]
[[ -d "$dest" && ! -e "$dest/assets" ]]
mkdir "$dest/assets"
for image in "$@"; do
  [[ "$image" =~ ^sha256:[0-9a-f]{64}$ ]]
  [[ $(docker image inspect -f '{{.Id}}' "$image") = "$image" ]]
  scratch=$(mktemp -d /tmp/beacon-compat-assets.XXXXXXXX)
  [[ "$scratch" =~ ^/tmp/beacon-compat-assets\.[A-Za-z0-9]+$ ]]
  cid=''
  cleanup() {
    if [[ -n "$cid" ]]; then docker rm "$cid" >/dev/null; fi
    rm -rf -- "$scratch"
  }
  trap cleanup EXIT
  cid=$(docker create --network none --entrypoint /bin/true "$image")
  [[ "$cid" =~ ^[a-f0-9]{64}$ ]]
  docker cp "$cid:/srv/assets/." "$scratch/"
  [[ $(find "$scratch" -mindepth 1 -maxdepth 1 -type f | wc -l) -ge 1 ]]
  [[ $(du -sb "$scratch" | cut -f1) -le 67108864 ]]
  for file in "$scratch"/*; do
    [[ -f "$file" && ! -L "$file" ]]
    name=${file##*/}
    [[ "$name" =~ ^[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8}\.(js|css|webp|woff2)$ ]]
    target="$dest/assets/$name"
    if [[ -e "$target" ]]; then cmp -s "$file" "$target"; else install -m 0644 -- "$file" "$target"; fi
  done
  cleanup
  trap - EXIT
done
(cd "$dest/assets"; sha256sum -- *)
