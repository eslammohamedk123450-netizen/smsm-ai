#!/usr/bin/env bash
# The gate record's two ends, in one file, because they were fixed twice in opposite directions and each
# fix broke the other: gate.sh wrote `steps=N skipped=0`, deploy-functions.sh required the line to end at
# `steps=N`, and every publish was refused. A writer and a reader that live apart drift apart; a test in
# scripts/gate_record_test.sh hands the writer's line to the reader, so a change to either one alone
# turns red in the same commit.
#
# The line a gate writes for a commit. `skipped` is not a field: a step that did not run is not a step
# that passed, and the count is what the gate ran.
gate_record_line() {
  printf 'GATE PASSED %s tree=%s gate=%s %s steps=%s\n' "$1" "$2" "$3" "$4" "$5"
}

# Does this record prove the gate ran, at this commit and this tree, with the gate file the commit holds?
gate_record_matches() {
  record=$1
  sha=$2
  tree=$3
  blob=$4
  steps=$5
  grep -qx "GATE PASSED $sha tree=$tree gate=$blob .* steps=$steps" "$record"
}
