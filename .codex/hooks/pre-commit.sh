#!/usr/bin/env bash
# Runs TypeScript check and ESLint on staged TS/TSX files.
# Sourced by .husky/pre-commit.

echo "Checking AI guidance docs..."
if ! pnpm docs:check; then
  echo "AI guidance docs drifted; fix before committing." >&2
  exit 2
fi

echo "Checking generated agent setup..."
if ! pnpm sync:ai:check; then
  echo "Generated agent setup drifted; run pnpm sync:ai." >&2
  exit 2
fi

echo "Checking PWA manifests..."
if ! pnpm -s pwa:check; then
  echo "PWA manifest scopes collide - see .claude/skills/pwa-install/SKILL.md" >&2
  exit 2
fi

echo "Running TypeScript check..."
if ! pnpm tsc --noEmit; then
  echo "TypeScript errors — fix before committing." >&2
  exit 2
fi

run_tests() (
  # Tests create foreign repositories. Git's hook environment must not make
  # their commands use this checkout's index, worktree or -c configuration.
  test_git_env=$(git rev-parse --local-env-vars) || exit 1
  while IFS= read -r test_git_variable; do
    unset "$test_git_variable"
  done <<< "$test_git_env"
  "$@"
)

# DLV-181: a Local delivery's Seal commit sets ERA_SEAL_TESTS=related
# (scripts/delivery-v2/local-lane.mjs) and runs only the tests related to the
# staged files. The full suite runs when the merge is committed on main, where
# the variable is never set. Test setup, config or dependency changes still
# run everything.
full_tests=1
RELATED=()
if [ "${ERA_SEAL_TESTS:-}" = "related" ]; then
  full_tests=0
  while IFS= read -r -d '' file; do
    case "$file" in
      package.json|pnpm-lock.yaml|vitest.config.*|tsconfig*.json|tests/setup/*) full_tests=1 ;;
      *.ts|*.tsx|*.js|*.jsx|*.mjs|*.cjs|*.mts|*.cts) RELATED+=("$file") ;;
    esac
  done < <(git diff --cached --name-only --diff-filter=ACMR -z)
fi

if [ "$full_tests" = 1 ]; then
  echo "Running unit tests..."
  tests=(pnpm test)
else
  echo "Running related unit tests..."
  tests=(pnpm vitest related --run --passWithNoTests "${RELATED[@]}")
fi
if [ "$full_tests" = 0 ] && [ "${#RELATED[@]}" -eq 0 ]; then
  echo "Related tests: none (no code files staged)."
elif ! run_tests "${tests[@]}"; then
  echo "Unit tests failed — fix before committing." >&2
  exit 2
fi

STAGED=()
while IFS= read -r -d '' file; do
  [[ "$file" == *.ts || "$file" == *.tsx ]] && STAGED+=("$file")
done < <(git diff --cached --name-only --diff-filter=ACM -z)
if [ "${#STAGED[@]}" -gt 0 ]; then
  echo "Running ESLint on staged files..."
  if ! pnpm eslint --max-warnings=0 -- "${STAGED[@]}"; then
    echo "ESLint errors — fix before committing." >&2
    exit 2
  fi
fi
