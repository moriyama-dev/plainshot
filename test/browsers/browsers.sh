#!/usr/bin/env bash
# Runs the end-to-end test in the real Microsoft Edge and Google Chrome, with a
# window, inside a Docker container that has its own virtual display.
#
#   browsers.sh build                     build the image (Edge, Chrome, Xvfb)
#   browsers.sh test [edge|chrome|all] [options]
#       --headless      run without a window
#       --minimized     minimize the browser window while a site is captured
#       --out DIR       keep the ZIP files and pictures of the screen in DIR
#   browsers.sh versions                  print the browser versions in the image
#   browsers.sh shell                     a shell in the container, for a closer look
#   browsers.sh status                    list what this script has left behind
#   browsers.sh clean                     remove its containers and the image
#
# Run `npm run build` first; the test loads dist/.
#
# The container gets no network (the test serves its own pages on 127.0.0.1),
# no capabilities, and the project read-only. Everything this script creates
# carries the label below, and clean only ever touches things with that label.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
project=$(cd "$here/../.." && pwd)

label='moriyama.test=plainshot'
image='local-plainshot-browsers:latest'

die() {
  echo "browsers.sh: $*" >&2
  exit 1
}

binary_of() {
  case "$1" in
    edge) echo /usr/bin/microsoft-edge-stable ;;
    chrome) echo /usr/bin/google-chrome-stable ;;
    *) die "unknown browser: $1 (edge, chrome or all)" ;;
  esac
}

have_image() {
  docker image inspect "$image" >/dev/null 2>&1
}

# Arguments shared by every container this script starts.
limits=(
  --rm --init
  --label "$label"
  --cap-drop ALL
  --security-opt no-new-privileges
  --pids-limit 2048
  --memory 4g
  --shm-size 1g
  --user "$(id -u):$(id -g)"
  -e HOME=/tmp/home
  -v "$project":/work:ro
)

cmd_build() {
  docker build --label "$label" -t "$image" "$here"
}

cmd_versions() {
  have_image || cmd_build
  docker run "${limits[@]}" --network none "$image" sh -c \
    'microsoft-edge-stable --version; google-chrome-stable --version; echo "Node $(node --version)"'
}

cmd_test() {
  local which=all headful=1 window='' out=''
  while [ $# -gt 0 ]; do
    case "$1" in
      edge | chrome | all) which=$1 ;;
      --headless) headful=0 ;;
      --minimized) window=minimized ;;
      --out)
        shift
        [ $# -gt 0 ] || die '--out needs a folder'
        out=$1
        ;;
      *) die "unknown option: $1" ;;
    esac
    shift
  done

  [ -f "$project/dist/manifest.json" ] || die 'dist/ is missing; run "npm run build" first'
  [ -d "$project/node_modules/puppeteer-core" ] || die 'node_modules is missing; run "npm ci" first'
  have_image || cmd_build

  local browsers=("$which")
  [ "$which" = all ] && browsers=(edge chrome)

  local browser failed=0
  for browser in "${browsers[@]}"; do
    local extra=()
    if [ -n "$out" ]; then
      mkdir -p "$out/$browser"
      extra+=(-v "$(cd "$out/$browser" && pwd)":/out -e E2E_KEEP=/out -e SHOTS="$headful")
    fi
    echo "== $browser ($([ "$headful" = 1 ] && echo 'with a window' || echo headless)${window:+, $window}) =="
    docker run "${limits[@]}" --network none \
      --name "plainshot-browsers-$browser-$$" \
      -e CHROME_PATH="$(binary_of "$browser")" \
      -e E2E_NO_SANDBOX=1 \
      -e E2E_HEADFUL="$headful" \
      -e E2E_WINDOW="$window" \
      ${extra[@]+"${extra[@]}"} \
      "$image" run-e2e || failed=1
  done
  return "$failed"
}

cmd_shell() {
  have_image || cmd_build
  docker run "${limits[@]}" --network none -it "$image" bash
}

cmd_status() {
  docker ps -a --filter "label=$label" --format 'container  {{.Names}}  {{.Status}}'
  docker images --filter "label=$label" --format 'image      {{.Repository}}:{{.Tag}}  {{.Size}}'
}

cmd_clean() {
  local ids
  ids=$(docker ps -a --filter "label=$label" -q)
  [ -z "$ids" ] || docker rm -f $ids >/dev/null
  ids=$(docker images --filter "label=$label" -q | sort -u)
  [ -z "$ids" ] || docker rmi -f $ids >/dev/null
  echo 'removed the containers and the image'
}

command=${1:-}
[ $# -gt 0 ] && shift
case "$command" in
  build) cmd_build ;;
  test) cmd_test "$@" ;;
  versions) cmd_versions ;;
  shell) cmd_shell ;;
  status) cmd_status ;;
  clean) cmd_clean ;;
  *) die 'usage: browsers.sh build | test [edge|chrome|all] [--headless] [--minimized] [--out DIR] | versions | shell | status | clean' ;;
esac
