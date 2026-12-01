---
name: report
description: Write or update Pulse reports with the tech-writer agent — a feature report, the course final report, or a private viva question bank — using only what the repo can prove. Use near a release, before the final, or to prepare for the viva.
argument-hint: '[F-id | final | viva <topic>]'
disable-model-invocation: true
---

Report: $ARGUMENTS

1. Work out the mode:
   - `F<nnn>` → feature report in `docs/features/F<nnn>-*/14-report.md`
   - `final` → course final report in `docs/report/`
   - `viva <topic>` → private viva bank in `notes/viva/` (git ignores `notes/`)
2. Gather the evidence first, yourself, and put it in the brief: `git log --oneline -30`, merged
   PRs (`gh pr list --state merged --limit 30` if available), and the latest `/verify` result if
   the person has one. The tech-writer can't run commands.
3. Run `tech-writer` with: the mode, the output path, the evidence, and the sources to use
   (`docs/plan/`, `docs/features/`, `docs/adr/`, `docs/proposal/`).
4. Show the person what was written, the list of `TODO: evidence` items, and anything that
   contradicts the plan.
5. For `final` and feature reports, run `public-safety-reviewer` on the new files before the person
   commits them.
