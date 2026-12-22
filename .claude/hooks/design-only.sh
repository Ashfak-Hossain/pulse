#!/bin/sh
# PreToolUse (Write, Edit, MultiEdit) for the design agents in .claude/agents/.
# "Agents design, humans code": a design agent may only write inside the folders passed as
# arguments (paths relative to the repo root), for example:
#   design-only.sh docs/features
#   design-only.sh docs/features docs/report notes/viva
# Anything else (apps/, packages/, .github/, config) is blocked, so production code is always
# written by a person. The project-wide guard-files.sh still runs as well.
f=$(jq -r '.tool_input.file_path // ""')
[ -n "$f" ] || exit 0
root="${CLAUDE_PROJECT_DIR:-$(pwd)}"

block() {
  echo "Blocked by .claude/hooks/design-only.sh: $1" >&2
  echo "Design agents write design documents only; people write the code." >&2
  exit 2
}

case "$f" in
  *..*) block "paths with '..' are not allowed ($f)." ;;
  /*) abs="$f" ;;
  *) abs="$root/$f" ;;
esac

[ "$#" -gt 0 ] || block "no allowed folders were given to the hook."
for dir in "$@"; do
  case "$abs" in
    "$root/$dir"/*) exit 0 ;;
  esac
done
block "${abs#"$root"/} is outside the allowed folders ($*)."
