#!/bin/sh
# Runs inside the container: starts a display and a window manager, then the
# end-to-end test. SHOTS=1 also saves a picture of the screen every two
# seconds to /out, to see what a person at the desk would have seen.
set -eu

export HOME="${HOME:-/tmp/home}"
mkdir -p "$HOME"

exec xvfb-run -a -s "-screen 0 1600x1000x24" sh -c '
  openbox >/dev/null 2>&1 &
  if [ "${SHOTS:-}" = "1" ]; then
    (
      n=0
      while sleep 2; do
        n=$((n + 1))
        scrot -o "/out/screen-$(printf "%03d" "$n").png" 2>/dev/null || true
      done
    ) &
  fi
  node scripts/e2e.mjs
'
