# 0013 — No AI features for the pilot; requests use a map form

Status: proposed
Date: 2026-11-29

Supersedes [0012](0012-request-understanding-without-rule-parser.md).

## Context

The plan had three AI features: a local model that reads typed English and Banglish requests
(S43 + S56, ADR 0012), a LightGBM departure forecast (S63) and a Gemini onboarding agent (S64,
already cut on 18 Nov). Each one needs data collection, training, evaluation and a non-AI
fallback (CLAUDE.md rule 10) before it is worth anything.

On 29 Nov the matching and trip path (S34 → S39 → S44 → S45 → S46 → S54) is about five days
behind, and the final is around 13 Dec. The pilot needs riders to be matched and to ride; it does
not need free text or a learned forecast. The fallbacks were already planned as the real
features: the structured request form and the habit-blend baseline in S53.

## Decision

No AI features until after the final. The request flow works like a ride-hailing app:

1. The rider picks the pickup point on a map, or taps their saved home (S35 preference).
2. The other end is a campus gate or meeting point (S36 places).
3. They choose **Go now** or **At a time** (or "after my class" from the routine) and tap Request.

That form posts the structured fields `POST /requests` already takes (S42). Matching stays
timetable-aware pooling in campus batches; only the way a request is entered changes.

Moved to Future: S43 request parser (PRs #69 and #70 are closed unmerged), S56 request model,
S63 LightGBM forecast, S64 onboarding agent. `packages/request-parser`, `services/forecast` and
`services/request-model` are not created. The habit blend in S53 stays: it is a plain average of
past delays, not a model.

## Alternatives

| Option                                | Why not                                                                        |
| ------------------------------------- | ------------------------------------------------------------------------------ |
| Keep ADR 0012 (model later, form now) | The model slice still takes lab time and A's time away from the matching path. |
| Keep only the LightGBM forecast       | Needs weeks of real trips to train on; the pilot is one week long.             |
| Keep the rule parser from PR #69      | A second language engine to maintain, and the form already covers every field. |

## Consequences

- Objective O3 ("AI better than the simple version") is not met. The final report says so and
  why; the habit-blend baseline is reported on its own.
- The S50 request screen is the map form with no text box (plan 10 §6 chips are dropped).
- CLAUDE.md rules 8 and 10 stay: they apply to any AI feature added later.
- Plan 01 (O3), 02, 09, 10, 12, README, `docs/architecture.md` and `CLAUDE.md` are updated to
  match.
