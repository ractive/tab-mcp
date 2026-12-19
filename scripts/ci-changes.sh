#!/usr/bin/env bash
# CI's first step after the checkout (ci.yml, every test job): writes two outputs to
# $GITHUB_OUTPUT; a job's later steps run only when its output is true.
#
# - code=false when a pull request changes only kb/, which nothing that is built or
#   tested reads, code=true otherwise: the fast job's.
# - browser=false when a pull request changes only kb/ and Markdown files (*.md),
#   which no browser test reads (scripts/test-browser.test.ts checks that no browser
#   test reaches one), browser=true otherwise: the browser jobs'. Such a pull request
#   still runs the fast job, since unit tests read the docs.
#
# The pull request's changes are its merge commit (HEAD) against the base (HEAD^1),
# which the checkout fetches with fetch-depth 2. Without rename detection, so a file
# moved into kb/ or renamed to .md counts as deleted where it was; every kind of
# change is listed (no --diff-filter). A push, a missing merge commit or an empty
# diff run everything. EVENT is github.event_name. scripts/ci-changes.test.ts runs
# it on a scratch repository.
set -euo pipefail

code=true
browser=true
if [ "${EVENT:-}" = pull_request ] && git rev-parse --verify --quiet HEAD^2 > /dev/null; then
  changed=$(git diff --name-only --no-renames HEAD^1 HEAD)
  git diff --stat --no-renames HEAD^1 HEAD | tail -n 1
  # Here-strings, not pipes: with pipefail, grep -q leaving early could fail printf.
  if [ -n "$changed" ] && ! grep -qv '^kb/' <<< "$changed"; then
    echo "Only kb/ changed: nothing to build or test."
    code=false
    browser=false
  elif [ -n "$changed" ] && ! grep -qvE '^kb/|\.md$' <<< "$changed"; then
    echo "Only kb/ and Markdown files changed: no browser test reads them, the browser jobs skip."
    browser=false
  fi
fi
echo "code=$code" >> "$GITHUB_OUTPUT"
echo "browser=$browser" >> "$GITHUB_OUTPUT"
