#!/usr/bin/env bash
set -euo pipefail

target=$1
stage=packages/kask/.crust
out=build-output
exe=
case $target in windows-*) exe=.exe ;; esac

# Keep macOS tar from adding ._ metadata files, which crust combine rejects.
export COPYFILE_DISABLE=1

rm -rf "$out"
mkdir -p "$out"/{artifacts,download,unpacked}

bun install --frozen-lockfile
bun run build

cp -R "$stage/$target/bin/." "$stage/$target/LICENSE" "$out/download/"
mv "$out/download/kask-bun-$target$exe" "$out/download/kask$exe"
tar -czf "$out/artifacts/kask-$target.tar.gz" -C "$out/download" .
tar -czf "$out/artifacts/stage-$target.tar.gz" -C "$stage" .

tar -xzf "$out/artifacts/kask-$target.tar.gz" -C "$out/unpacked"
bun packages/kask/test/smoke.ts "$out/unpacked"

npm install --global --install-links --prefix "$out/npm" "./$stage/$target" "./$stage/root"
npm_bin=$out/npm
[ -n "$exe" ] || npm_bin=$out/npm/bin
bun packages/kask/test/smoke.ts "$npm_bin"
