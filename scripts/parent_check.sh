#!/bin/sh
# Is the branch being published based on the live tip?
#
# On 17 Dec three branches reached publish with a base older than the live tip. The last one,
# 9579011, had merge-base 4fce4e30 while the live tip was three commits ahead, so publishing it
# would have dropped v513, v514 and v515 - 280 lines, most of them the day's work - with no red
# step anywhere. The suite is green on both trees, so no test can see it: only the two shas,
# compared, can.
#
# Both shas are printed on one line, because a reader has to see them rather than trust a word.
# Exit 1 when they differ, and when either ref cannot be read: passing blind is how a branch cut
# from an old tree gets published.
#
# Usage: parent_check.sh <repo-dir> <branch-ref> [live-ref]
#   branch-ref  the branch going to publish, as a ref that resolves here: origin/fix/x
#   live-ref    defaults to origin/release/v1, or LIVE_TIP_REF
set -eu
repo="${1:?usage: parent_check.sh <repo-dir> <branch-ref> [live-ref]}"
branch="${2:?usage: parent_check.sh <repo-dir> <branch-ref> [live-ref]}"
live_ref="${3:-${LIVE_TIP_REF:-origin/release/v1}}"

live="$(git -C "$repo" rev-parse --verify -q "$live_ref" 2>/dev/null || true)"
head="$(git -C "$repo" rev-parse --verify -q "$branch" 2>/dev/null || true)"
if [ -z "$live" ] || [ -z "$head" ]; then
  echo "cannot read both refs, so the branch's parent cannot be compared - refusing rather than passing blind"
  echo "  $live_ref: ${live:-<not in this checkout>}"
  echo "  $branch: ${head:-<not in this checkout>}"
  exit 1
fi
base="$(git -C "$repo" merge-base "$live" "$head" 2>/dev/null || true)"
if [ -z "$base" ]; then
  echo "the two refs share no history, so there is no parent to compare - refusing"
  echo "  $live_ref $(git -C "$repo" rev-parse --short "$live")"
  echo "  $branch $(git -C "$repo" rev-parse --short "$head")"
  exit 1
fi
# One line, both shas, always - before the verdict, so a red and a green print the same evidence.
echo "base=$(git -C "$repo" rev-parse --short "$base") live=$(git -C "$repo" rev-parse --short "$live") branch=$branch"
if [ "$base" = "$live" ]; then
  exit 0
fi
commits="$(git -C "$repo" rev-list --count "$base..$live" 2>/dev/null || echo '?')"
stat="$(git -C "$repo" diff --shortstat "$base" "$live" 2>/dev/null || true)"
echo "the branch is cut from $(git -C "$repo" rev-parse --short "$base"), behind $(git -C "$repo" rev-parse --short "$live"): publishing it drops $commits commit(s) from the live tip${stat:+ ($stat)}"
exit 1
