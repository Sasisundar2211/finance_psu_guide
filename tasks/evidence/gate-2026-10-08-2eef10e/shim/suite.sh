#!/usr/bin/env bash
# Local test runner for test/ui-mock/*.browse.sh with the Playwright shim.
# usage: suite.sh <serverless dir> <outdir> <suite...>
SH=<scratchpad>/bshim
FX=<scratchpad>/fixtures
dir=$1; out=$2; shift 2; cd "$dir" || exit 2
free() { ! curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$1/"; }
for s in "$@"; do
  for i in $(seq 1 30); do free 8798 && free 8799 && break; sleep 0.5; done
  node "$SH/daemon.mjs" > "$out/shim-$s.log" 2>&1 & DP=$!
  node test/ui-mock/server.mjs 8799 > "$out/mock-$s.log" 2>&1 & MP=$!
  for i in $(seq 1 30); do curl -s -o /dev/null -d '["url"]' http://127.0.0.1:8798/ && curl -s -o /dev/null http://127.0.0.1:8799/ && break; sleep 0.5; done
  B="$SH/B" F="$FX" timeout 900 bash "test/ui-mock/$s.browse.sh" > "$out/ui-$s.txt" 2>&1; rc=$?
  pkill -9 -P "$DP" 2>/dev/null; kill -9 "$MP" "$DP" 2>/dev/null
  echo "$s rc=$rc ok=$(grep -c '^ok' "$out/ui-$s.txt") $(grep -m1 '^FAIL' "$out/ui-$s.txt" | cut -c1-160)"
done
