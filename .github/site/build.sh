#!/usr/bin/env bash
# Builds the site from the checkout it is run in ($1) into a folder ($2):
# the repository as it is, plus the pages the editor build writes at its
# root. pages.yml runs it twice: on main's newest commit for the site's
# root, and on the newest commit Check main passed for /stable/.
set -euo pipefail
src=$(cd "$1" && pwd)
mkdir -p "$2"
out=$(cd "$2" && pwd)
(cd "$src/ters" && npm ci && npm run build-editor && node cli/bundle.ts -o ../ters.mjs)
(cd "$src" && git archive HEAD | tar -x -C "$out")
(cd "$src" && cp -r index.html learn.html tutorial.html guide.html reactive.html shaders.html apps prebuilt runtimes library.*.js example-files example-checks checks.json ters.mjs "$out/")
