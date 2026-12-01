---
name: prime
description: Start-of-session briefing for Pulse — slice history, features in design, what is running, what is next, git state and blockers, ending in one next command. Use at the start of every session or after a context reset.
---

Build a short briefing. Read only what is listed; do not read source code.

1. `notes/slices.md` — the slice table.
2. `notes/progress.md` if it exists (private; teammates may not have one).
3. The newest entry of the newest file in `notes/log/` if it exists (the last session).
4. If the running slice has a spec in `notes/slices/`, read its "Acceptance checks" section only.
5. Features: for each `docs/features/F*/status.md`, read only the header lines (`Lane`, `Next:`)
   and the Slices table. A feature is **in design** until Gate 5 is approved, then **in build**
   until all its slices are merged.
6. Release: the release table in `docs/plan/12-roadmap.md` §1; note which wave is open.
7. Git: `git branch --show-current`, `git status --short | head -20`,
   `git log --oneline -5`, and `git rev-list --left-right --count main...HEAD` (ahead/behind).
8. If `gh` is logged in and a remote exists: `gh pr list --limit 5` (skip silently otherwise).

Then print exactly this layout, nothing longer than ~32 lines:

```
## Pulse — <date>
Branch <name> · <N> ahead / <M> behind main · working tree <clean | N changes>
Release  <Alpha | Beta | 1.0> open (wave <n>)

Done     S01 …, S02 …              (last 3, newest last)
Running  Sxx <title> — <author> — <branch>
Features F001 <title> — <phase, e.g. "design · Gate 1"> — next: <its Next: line, short>
Next     Syy <title>
Blocked  <slices or "none">

Last session: <one line from the log>
Next step:    <the single next concrete action, as a command: /slice S80 · /feature F001 · …>
Watch out:    <blockers, failing checks, uncommitted work on main, or "nothing">
```

**Choosing the next step**, first match wins:

1. Unfinished work on the current branch (a running slice, uncommitted changes, an open PR with
   review comments) → finish it.
2. A feature waiting at a gate → `/feature F<nnn>` to take that decision.
3. The next slice in roadmap order whose dependencies are merged. If it belongs to a feature still
   in design (it appears in that feature's Slices table), the next step is `/feature F<nnn>`, not
   `/slice`. If it is a new feature-sized item with no folder yet and is lane L or M, propose
   `/feature <title>`; otherwise `/slice <id>`.
4. All of the open wave's slices merged → run the release gate for that wave (devops-sre writes
   the checklist, see `docs/company/README.md` §5).

For a slice about to start, say that Ashfak picks the author (himself, M2/M3, or Claude), unless
the slice board already records one.

If the current branch does not match the running slice, or there are uncommitted changes on
`main`, say so under "Watch out". End by asking whether to continue with the next step.
