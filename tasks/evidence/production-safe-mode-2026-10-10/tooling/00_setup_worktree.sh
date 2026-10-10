#!/usr/bin/env bash
# Safe-mode release: create the clean production worktree at EXACTLY the gate-green commit and give it the two
# git-ignored Neon configuration files from the RC6.2 production worktree (copied, never printed). OPERATOR-RUN.
#
#   SHA=<full commit> bash 00_setup_worktree.sh
set -euo pipefail
SHA=${SHA:?set SHA to the full release commit}
WT=/d/financepsuguide-safe-mode-deploy
SRC=/d/financepsuguide-rc2/serverless
die() { echo "REFUSED: $*" >&2; exit 1; }

[ -d "$WT" ] || git -C /d/financepsuguide-final-production worktree add --detach "$WT" "$SHA" >/dev/null
[ "$(git -C "$WT" rev-parse HEAD)" = "$SHA" ] || die "worktree HEAD is not $SHA"
for f in .env.neon.production .env.neon.development; do
  [ -f "$SRC/$f" ] || die "$SRC/$f missing"
  cp "$SRC/$f" "$WT/serverless/$f"
  git -C "$WT" check-ignore -q "serverless/$f" || die "$f is not git-ignored in the release tree"
done
[ -z "$(git -C "$WT" status --porcelain)" ] || die "worktree not clean"
echo "worktree $WT at $SHA, clean; production + development Neon configuration in place (git-ignored)"
