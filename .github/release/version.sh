#!/usr/bin/env bash
# .github/release/version.sh: the release workflow's first step. Says which version this run releases and
# refuses, before anything is built or pushed, a run that must not release:
#   - a version that is not exactly vX.Y.Z (whole-string match: a multi-line value is refused);
#   - a dispatch from another ref than main (main is the only branch that went through the QA gate);
#   - a version whose tag already exists on another commit. Without this, a second dispatch with the
#     same version re-pushed :vX.Y.Z with other code and deployed it, while the tag and the GitHub
#     release still named the first commit (datefinder, 2026-12-29, v0.6.1, pazka/hosh-management#134; same
#     guard as pazka/datefinder scripts/release-version.sh, reviewed there in #23).
#     A re-run on the very commit of the tag is allowed (retry after a failed deploy).
# Env (set by GitHub Actions): GITHUB_EVENT_NAME, GITHUB_REF, GITHUB_REF_NAME, GITHUB_SHA,
# GITHUB_OUTPUT; INPUT_VERSION (workflow_dispatch input). RELEASE_REMOTE: git remote or path whose
# tags are checked (default: origin). Writes tag= and minor= to GITHUB_OUTPUT.
# Tests: .github/release/version.test.mjs (CI test job).
set -euo pipefail

if [ "${GITHUB_EVENT_NAME:-}" = workflow_dispatch ]; then
  tag="${INPUT_VERSION:-}"
  if [ "${GITHUB_REF:-}" != refs/heads/main ]; then
    echo "::error::a release must be dispatched from main (got ${GITHUB_REF:-nothing}). Nothing was released." >&2
    exit 1
  fi
else
  tag="${GITHUB_REF_NAME:-}"
fi

if ! [[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "::error::version must be vX.Y.Z (got '$tag'). Nothing was released." >&2
  exit 1
fi

sha="${GITHUB_SHA:?GITHUB_SHA is not set}"
# The commit the tag names: the peeled line (annotated tag) wins over the tag object itself.
if ! remote_tags="$(git ls-remote --tags "${RELEASE_REMOTE:-origin}")"; then
  echo "::error::cannot list the tags of ${RELEASE_REMOTE:-origin}. Nothing was released." >&2
  exit 1
fi
tagged="$(printf '%s\n' "$remote_tags" | awk -v t="refs/tags/$tag" \
  '$2 == t "^{}" { p = $1 } $2 == t { c = $1 } END { print (p != "" ? p : c) }')"
if [ -n "$tagged" ] && [ "$tagged" != "$sha" ]; then
  echo "::error::tag $tag already exists on $tagged, not on the commit of this run ($sha). Pick the next version. Nothing was released." >&2
  exit 1
fi

minor="$(echo "${tag#v}" | cut -d. -f1,2)"
echo "release $tag (minor $minor) from $sha"
{
  echo "tag=$tag"
  echo "minor=$minor"
} >> "${GITHUB_OUTPUT:?GITHUB_OUTPUT is not set}"
