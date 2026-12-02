#!/bin/sh
# One command to ship the sudoku: build, run every check, and only if they all pass commit and push the source
# (main) and the built site (gh-pages). Other games on the site live in their own folders and are left alone.
# Usage: ./publish.sh "what changed"
set -e
[ -n "$1" ] || { echo "usage: ./publish.sh \"what changed\""; exit 1; }
cd "$(dirname "$0")"
git fetch -q origin +refs/heads/main:refs/remotes/origin/main +refs/heads/gh-pages:refs/remotes/origin/gh-pages
git merge -q --ff-only origin/main
npm test
git add -A
git commit -q -m "[claude] $1

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>" || echo "nothing new to commit on main"
git push -q origin main
PAGES="$(mktemp -d)"
git worktree add -q --detach "$PAGES" origin/gh-pages
for f in index.html sw.js manifest.webmanifest icon-180.png icon-512.png; do cp "pwa/$f" "$PAGES/$f"; done
git -C "$PAGES" add index.html sw.js manifest.webmanifest icon-180.png icon-512.png
git -C "$PAGES" commit -q -m "[claude] Built site: $1

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>" || echo "site already up to date"
git -C "$PAGES" push -q origin HEAD:gh-pages
git worktree remove --force "$PAGES"
echo "published: $(grep -o 'Version 2026[^<]*' pwa/index.html)"
