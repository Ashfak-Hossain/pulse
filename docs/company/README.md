# Pulse company handbook (Claude Code agents)

Pulse is built by three people and a company of Claude Code agents. The agents work like the
design side of a Silicon Valley product team: they research, specify, model threats, plan tests
and review. **Design agents never write code.** Ashfak decides for each slice who writes it:
himself, M2 or M3, or Claude in the main session through `/slice`. Whoever writes it, the
slice's owner must be able to defend it in the viva. Ashfak approves every phase.

This page is the operating manual. The roles live in `.claude/agents/`, the workflows in
`.claude/skills/`, and each feature's documents in `docs/features/`.

## 1. Org chart

```mermaid
flowchart TB
  YOU["Ashfak · team lead<br/>approves every gate"] --> EM["/feature<br/>engineering manager"]
  EM --> PROD["Product<br/>research · PM · design"]
  EM --> ARCH["Architecture<br/>solution · API<br/>data · frontend"]
  EM --> QUAL["Quality and platform<br/>threat · test<br/>performance · SRE"]
  PROD --> BOARD["Design review<br/>principal engineer"]
  ARCH --> BOARD
  QUAL --> BOARD
  BOARD --> TL["Delivery<br/>tech lead → slices"]
  TL --> PEOPLE["Build: author per slice<br/>Ashfak picks"]
  PEOPLE --> CRB["Code review board<br/>7 reviewers · /review"]
  CRB --> TW["Comms<br/>tech writer → reports"]
```

The engineering manager is a **skill** (`/feature`) that runs in your main session, not an agent.
Subagents could start other subagents, but a gate needs you in the conversation, and the main
session is the only place that can stop, ask you and wait. The role agents have no `Agent` tool,
so they can't spawn more agents and multiply the cost.

## 2. Roles

| Department          | Agent                    | Writes                  | Model   |
| ------------------- | ------------------------ | ----------------------- | ------- |
| Product             | `ux-researcher`          | `01-research.md`        | sonnet  |
| Product             | `product-manager`        | `02-prd.md`             | sonnet  |
| Product             | `product-designer`       | `03-ux.md`              | sonnet  |
| Architecture        | `solution-architect`     | `04-architecture.md`    | opus    |
| Architecture        | `api-designer`           | `05-api.md`             | sonnet  |
| Architecture        | `data-architect`         | `06-data.md`            | sonnet  |
| Architecture        | `frontend-architect`     | `07-frontend.md`        | sonnet  |
| Quality             | `threat-modeler`         | `08-threat-model.md`    | opus    |
| Quality             | `test-architect`         | `09-test-plan.md`       | sonnet  |
| Quality             | `performance-engineer`   | `10-performance.md`     | sonnet  |
| Platform            | `devops-sre`             | `11-operations.md`      | sonnet  |
| Design review board | `principal-engineer`     | `12-design-review.md`   | opus    |
| Delivery            | `tech-lead`              | `13-delivery-plan.md`   | sonnet  |
| Comms               | `tech-writer`            | `14-report.md`, reports | sonnet  |
| Code review board   | `code-reviewer`          | review findings         | inherit |
| Code review board   | `readability-reviewer`   | review findings         | inherit |
| Code review board   | `security-reviewer`      | review findings         | inherit |
| Code review board   | `public-safety-reviewer` | review findings         | inherit |
| Code review board   | `migration-reviewer`     | review findings         | inherit |
| Code review board   | `events-reviewer`        | review findings         | inherit |
| Code review board   | `diagram-reviewer`       | review findings         | inherit |

Opus goes to the three roles where one wrong judgement costs the most (architecture, threats, the
final design review). If you hit plan limits, change `model: opus` to `sonnet` in those files.

## 3. How a feature flows

```mermaid
flowchart TB
  I["Intake · pick lane<br/>EM + you"] -->|"Gate 0: scope"| P1
  P1["Phase 1 · Discover<br/>research → PRD"] -->|"Gate 1: problem"| P2
  P2["Phase 2 · Shape<br/>UX ∥ architecture"] -->|"Gate 2: structure"| P3
  P3["Phase 3 · Specify<br/>API · data · UI · quality"] -->|"Gate 3: contracts"| P4
  P4["Phase 4 · Review<br/>principal ∥ diagrams"] -->|"Gate 4: approved"| P5
  P5["Phase 5 · Plan<br/>tech lead → slices"] -->|"Gate 5: plan"| B
  B["Phase 6 · Build<br/>/slice → /review → /pr"] --> S
  S["Phase 7 · Ship<br/>release + report"]
  P4 -.->|"rework"| P3
```

Not every change needs the whole company. `/feature` picks a **lane** at intake and asks you to
confirm it:

| Lane     | When                                                                                     | Agents                        |
| -------- | ---------------------------------------------------------------------------------------- | ----------------------------- |
| L · full | New module or public resource, crosses services, touches money, location, safety, grades | 11, +2 on demand              |
| M · lite | Changes one existing module, no new event                                                | 6                             |
| S · skip | One slice, no new contract                                                               | none: go straight to `/slice` |

In lane L, `ux-researcher` and `performance-engineer` run only on demand: research when the
feature rests on an untested belief about users, performance when it sits on a hot path (matcher,
realtime, location). `/feature` asks at Gate 0.

## 4. What you check at each gate

| Gate        | Ask yourself                                                                                                    |
| ----------- | --------------------------------------------------------------------------------------------------------------- |
| 0 Scope     | Is the lane right? Are its dependencies merged or planned first? Research or performance roles needed?          |
| 1 Problem   | Is the problem real (evidence, not just assumptions)? Is every story testable? Is v1 complete but small?        |
| 2 Structure | Do the screens cover every story? Is the architecture the simplest that works? Is the failure model convincing? |
| 3 Contracts | Do API, data and UI agree on names? Is every SR and NFR testable? Do you accept the residual risk?              |
| 4 Approved  | Are the blockers fixed? Can the owner answer the examiner's three questions?                                    |
| 5 Plan      | Is each slice ≤ ~400 lines and mergeable on its own? Is the order right by dependency and risk?                 |

At every gate you can answer **Approve**, **Approve with changes**, **Rework** or **Stop**.

## 5. Releases: from features to production

Features ship to **staging** as they finish; **production** happens per wave, after a release
gate. The waves are the ones in `docs/plan/12-roadmap.md`, and there is no deadline: a gate opens
when its checks pass, never because of a date.

| Release | Wave | Exit checks (devops-sre writes the checklist, Ashfak signs it off)                                                                  |
| ------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Alpha   | 1    | Core journey (sign in → request → match → crew → trip) works on staging; Postman and e2e green against staging; rollback tried once |
| Beta    | 2    | Trust and money on staging; backups with a tested restore; alerts and runbook; 2FA for admins; pilot with real AIUB users           |
| 1.0     | 3    | Simulator and fault-injection suites green; load target met; whole-system security review; first production deploy                  |

Staging (S54) comes right after the web shell and the real mailer, so every later feature is
proven on a real deploy, not only locally.

## 6. Where the documents live

```
docs/features/F001-ride-requests/
  status.md            gates, decisions, change requests, slice tracker (EM)
  00-brief.md          intake (EM)
  01-research.md … 14-report.md   one file per role, numbered in the order they are written
```

Each file has exactly one owner. Nobody edits another owner's file. If a later role finds a
problem upstream, it writes a **change request** in its own file, and the EM brings it to the
next gate. Gate decisions in `status.md` win over everything else.

## 7. Who does what

| Work                      | Agents                  | Ashfak                 | M2 · M3                |
| ------------------------- | ----------------------- | ---------------------- | ---------------------- |
| Feature documents (01–13) | write                   | approves at each gate  | read; comment at gates |
| ADRs                      | propose (architect)     | decides; `/new-adr`    | read                   |
| Production code and tests | never (design agents)   | picks the author       | write assigned slices  |
| Code review               | find issues (`/review`) | reviews and merges PRs | fix findings           |
| Reports and viva bank     | draft (`/report`)       | edits and owns         | own their chapters     |

## 8. Guard rails

- **Design agents can't touch code.** `.claude/hooks/design-only.sh` blocks every write outside
  `docs/features/` (plus `docs/report/` and `notes/viva/` for the tech writer). The project hooks
  (`guard-files.sh`, `guard-main.sh`) still apply.
- **No nested agents.** Roles have no `Agent` tool, so one feature can't explode into dozens of
  hidden agent runs.
- **Cold review.** The principal engineer reviews the documents without the authors' summaries,
  so it isn't persuaded by how confident the authors sound.
- **Authors don't check their own diagrams.** The diagram-reviewer renders them in phase 4.
- **Public repository.** Every document uses fake data. `public-safety-reviewer` runs before any
  push, as before.

## 9. Commands

| Command                | What it does                                                          |
| ---------------------- | --------------------------------------------------------------------- |
| `/feature <title>`     | Start a feature: intake, lane, then phase by phase with gates         |
| `/feature F001`        | Resume a feature from its `status.md`                                 |
| `/design-review F001`  | Re-run the principal engineer and diagram reviewer on a feature       |
| `/report F001`         | Feature report after shipping                                         |
| `/report final`        | Draft the course final report in `docs/report/`                       |
| `/report viva <topic>` | Private viva questions with model answers in `notes/viva/`            |
| `@agent-<name> …`      | Ask one role directly, e.g. `@agent-threat-modeler` for a quick check |

The build commands are unchanged: `/slice`, `/verify`, `/review`, `/pr`, `/prime`, `/wrap`.

## 10. Changing the company

- **Add a role:** copy a file in `.claude/agents/`, keep the hook and `skills: [company-contract]`,
  give it one output file, and add it to the phase table in `.claude/skills/feature/SKILL.md` and
  to §2 here.
- **Change the shared rules:** edit `.claude/skills/company-contract/SKILL.md`; every role loads
  it at startup.
- Keep descriptions short and distinct: Claude reads all of them to decide which agent to use.
