---
name: design-review
description: Re-run the independent design review on a Pulse feature folder — principal-engineer on every document plus diagram-reviewer on its Mermaid — and merge the verdicts. Use after design documents change, or before Gate 4.
argument-hint: '[F-id]'
---

Review feature: $ARGUMENTS

1. Find the folder `docs/features/$ARGUMENTS-*/`. Stop and say so if it doesn't exist.
2. Run in parallel, with no author summaries in the briefs:
   - `principal-engineer`: "Review every document in <folder> cold and write
     `12-design-review.md`."
   - `diagram-reviewer`: "Check the Mermaid diagrams in <folder>."
3. Merge into one answer: the verdict first, then blockers, then a table of the other findings
   (ID · severity · document § · fix · owning role), then diagram fixes.
4. Add a line to the folder's `status.md` under Decisions: the review date and verdict. Don't
   change any other document: owners fix their own files after the person decides.
