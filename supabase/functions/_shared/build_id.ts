// The commit this bundle was built from.
//
// `scripts/deploy-functions.sh` writes this line at publish time with `git rev-parse <rev>` before the
// bundle is made, and restores this default afterwards. The default is "unknown" so the tree builds and
// tests from a plain checkout: an absent value answers null, never a guess.
//
// This is knowledge of self, not a ledger read: the value is inside the bytes that shipped, so a
// process reporting it is reporting the code it is running rather than what a table says is live.
export const BUILD_SHA = "unknown";
