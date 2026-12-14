#!/bin/sh
# Rebuilds public/websockets-doom.{js,wasm}. Needs an activated Emscripten SDK, automake, autoconf, libtool and pkg-config.
set -e
here=$(cd "$(dirname "$0")" && pwd)
work=${1:-$here/.build}
[ -d "$work" ] || git clone https://github.com/cloudflare/doom-wasm "$work"
cd "$work"
git checkout -q 65e0d3a
git checkout -q -- .
git apply "$here/doom-wasm.patch"
cp "$here/oui.c" "$here/oui.h" src/doom/
emconfigure autoreconf -fiv
ac_cv_exeext=".html" emconfigure ./configure --host=none-none-none
emmake make
cp src/websockets-doom.js src/websockets-doom.wasm "$here/../public/"
