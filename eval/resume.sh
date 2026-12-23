#!/bin/sh
# Wait for the usage limit to reset, run what is left, repeat until done; then score.
cd "$(dirname "$0")/.." || exit 1
until [ "$(date +%H%M)" -ge "${START:-0545}" ] && [ "$(date +%H%M)" -lt 2300 ]; do sleep 300; done
for i in 1 2 3 4 5 6 7 8; do
  python3 eval/run.py eval/results/runs.jsonl; rc=$?
  [ $rc -eq 0 ] && break
  [ $rc -eq 3 ] || exit $rc
  sleep 3600
done
[ $rc -eq 0 ] && python3 eval/score.py eval/results/runs.jsonl eval/results
