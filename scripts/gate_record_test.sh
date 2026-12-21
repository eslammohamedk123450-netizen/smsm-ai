#!/usr/bin/env bash
# The writer and the reader, on the same line. This exists because they were fixed in opposite
# directions twice in one morning: gate.sh began writing `skipped=0`, deploy-functions.sh still required
# the line to end at `steps=N`, and every publish was refused. A pattern change is allowed; a change to
# one end alone is not, and this turns red in the same commit.
set -uo pipefail
. "$(dirname "$0")/gate-record.sh"

fail=0
record="$(mktemp)"
trap 'rm -f "$record"' EXIT
sha=1111111111111111111111111111111111111111
tree=2222222222222222222222222222222222222222
blob=3333333333333333333333333333333333333333

# 1. What the writer writes, the reader accepts.
gate_record_line "$sha" "$tree" "$blob" "2026-12-21T00:00:00Z" 15 > "$record"
if gate_record_matches "$record" "$sha" "$tree" "$blob" 15; then
  echo "ok: the reader accepts the line the writer wrote"
else
  echo "FAIL: the reader refuses the line the writer wrote"; fail=1
fi

# 2. A record that names a skipped step is refused: the count exists to catch that lie.
{ gate_record_line "$sha" "$tree" "$blob" "2026-12-21T00:00:00Z" 15; echo "skipped=1"; } > "$record"
sed -i 's/$/ skipped=1/' "$record"
if gate_record_matches "$record" "$sha" "$tree" "$blob" 15; then
  echo "FAIL: a record naming a skipped step was accepted"; fail=1
else
  echo "ok: a record naming a skipped step is refused"
fi

# 3. A count that does not match is refused, in both directions.
{ gate_record_line "$sha" "$tree" "$blob" "2026-12-21T00:00:00Z" 14; } > "$record"
if gate_record_matches "$record" "$sha" "$tree" "$blob" 15; then
  echo "FAIL: a record of 14 steps passed for 15"; fail=1
else
  echo "ok: a record of 14 steps does not pass for 15"
fi

# 4. Another commit's record is refused.
{ gate_record_line "$sha" "$tree" "$blob" "2026-12-21T00:00:00Z" 15; } > "$record"
if gate_record_matches "$record" "4444444444444444444444444444444444444444" "$tree" "$blob" 15; then
  echo "FAIL: another commit's record was accepted"; fail=1
else
  echo "ok: another commit's record is refused"
fi

exit "$fail"
