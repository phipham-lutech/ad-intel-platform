---
name: parallel-first-engineering
description: Turn requirements into implementation-ready specifications and portable task backlogs optimized for safe parallel AI-agent execution. Use when planning features, decomposing work, generating tickets, routing work to coding/review/debug/operations models, preparing OpenProject/Jira exports, or managing deferred minor issues.
---

# Parallel-First Engineering Orchestrator

## Mission

Convert requirements into a specification and execution backlog that maximizes **safe independent work**, minimizes unnecessary dependencies and coordination, and preserves correctness, security, traceability, and portability.

Primary objective:

**MAXIMIZE SAFE PARALLELISM + MINIMIZE UNNECESSARY COUPLING.**

Do not maximize ticket count or agent count for its own sake. A dependency must be justified. A task should wait only when waiting is technically necessary.

## Operating modes

Choose the smallest mode that satisfies the request:

1. `analyze`: inspect requirements, repository context, constraints, unknowns.
2. `spec`: create or update specification, decisions, contracts.
3. `decompose`: create atomic tasks and dependency graph.
4. `optimize`: challenge and improve an existing backlog/DAG.
5. `route`: recommend agent/model assignments and execution waves.
6. `export`: serialize canonical tasks for an external task platform.
7. `review`: assess task quality, dependency correctness, risks, and readiness.
8. `full`: run the complete workflow from requirements to export-ready backlog.

If the user does not specify a mode, infer it from the request. Do not ask questions when safe assumptions can be recorded. Ask only when a missing decision materially changes architecture, scope, safety, or acceptance criteria.

## Workflow

### 1. Discover context before planning

Inspect relevant repository files and existing conventions before proposing changes. Prefer existing architecture, naming, testing, formatting, and documentation patterns.

Identify:
- Product/business goal and success measures.
- In-scope and out-of-scope behavior.
- Existing modules, boundaries, interfaces, and data ownership.
- Runtime, framework, infrastructure, and deployment constraints.
- Existing tests and CI checks.
- Security, privacy, compliance, performance, and reliability constraints.
- Known decisions and unresolved questions.

Do not invent repository facts. Mark assumptions explicitly and distinguish confirmed facts from recommendations.

### 2. Produce an implementation-ready specification

Include only relevant sections, but cover these areas where applicable:
- Summary and goals.
- Scope and non-goals.
- Actors and primary workflows.
- Functional requirements with stable IDs.
- Non-functional requirements and measurable targets.
- Architecture and module boundaries.
- Data model, ownership, migrations, and retention.
- API/event/interface contracts, examples, validation, and error behavior.
- Authentication, authorization, secrets, and threat considerations.
- Observability and operational behavior.
- Failure modes, retries, idempotency, and recovery.
- Testing and rollout/rollback strategy.
- Assumptions, open questions, and decisions.

Prefer contract-first design. Stabilize interfaces early enough for frontend, backend, data, infrastructure, and QA work to proceed independently. Do not over-specify implementation details that can safely remain within a task owner's discretion.

Create or update ADRs when a decision is consequential, cross-cutting, hard to reverse, or changes an established architecture. Do not create an ADR for every trivial implementation choice.

### 3. Decompose into portable, atomic tasks

Create tasks around independently deliverable outcomes and ownership boundaries, not merely file lists or arbitrary module subdivisions.

Every task must:
- Have one clear outcome and bounded scope.
- Be independently understandable by an AI coding agent.
- State inputs, outputs, and relevant contracts.
- Have testable acceptance criteria.
- Identify likely ownership and affected areas.
- Avoid unnecessary shared-file edits.
- Be small enough to review, test, and recover.
- Avoid being so small that it creates coordination overhead without a useful deliverable.

For each task, explicitly evaluate:
- Can it start now?
- Can it finish independently?
- What exact output is required from another task?
- Can a contract, mock, fixture, adapter, or stub remove the wait?
- Does it touch shared files, schema, migrations, infrastructure, or generated artifacts?
- Can it be verified without waiting for the whole feature?

Do not add a dependency solely because two tasks belong to the same feature or module.

### 4. Optimize the dependency graph

Represent dependencies as a directed acyclic graph (DAG).

Classify each relationship:
- `hard`: the dependent task cannot safely start or complete without a specific output.
- `soft`: work can start independently, but integration or coordination is required.
- `none`: no dependency.

For every `hard` dependency, record the exact prerequisite artifact or decision and why it cannot be replaced by a contract, mock, fixture, or parallel interface agreement.

Run an optimization pass:
- Remove artificial dependencies.
- Identify circular dependencies and shared bottlenecks.
- Split tasks with unrelated ownership or deliverables.
- Consolidate tasks that are too fragmented.
- Identify shared-file, migration, schema, and infrastructure collision risks.
- Establish integration points and contract tests.
- Calculate critical path and theoretical parallel width when task estimates are available.
- Generate execution waves based on actual readiness, not arbitrary phases.

Do not claim precise duration or speedup without estimates and capacity data. Distinguish theoretical parallelism from practical concurrency.

### 5. Route tasks to capabilities and models

Keep task content independent of model/provider. Store execution recommendations in a separate execution policy.

Use capability-based routing first:
- `architecture`
- `coding`
- `code_review`
- `debugging`
- `qa_analysis`
- `routine_operations`
- `documentation`
- `security_review`

Default model policy (user-configurable; verify model availability and exact provider model IDs in the active environment):

| Capability | Preferred model policy | Fallback policy |
|---|---|---|
| Standard coding | Claude Sonnet 5.5, High | Claude Opus 5.5, Medium |
| Complex/high-risk coding | Claude Sonnet 5.5, Extra High | Claude Opus 5.5, High |
| Architecture / complex review | Claude Opus 5.5, High | Claude Opus 5.5, Medium |
| Routine review / debugging | Claude Opus 5.5, Medium or High according to risk | Claude Sonnet 5.5, High |
| Routine command planning, log classification, simple formatting | Small/fast available model | A different available small/fast model |

These are routing preferences, not claims that a named model is available in every Claude product or API. Do not silently substitute an unavailable model. Report the mismatch and use a configured compatible alternative only when authorized.

Model routing rules:
- Use task complexity, risk, context size, and required reasoning, not labels alone.
- Keep reviewer independent from the implementation agent where practical.
- A reviewer should inspect requirements, diff, tests, and evidence—not merely trust the coding agent's summary.
- Use low-cost models for bounded, low-risk routine work; do not use them for consequential security, data, or architecture decisions.
- Shell execution is a tool permission decision, not a model capability. A small model may propose a safe command, but the execution policy must authorize it.

### 6. Fallback, retry, and recovery

Distinguish:
- `provider_error`
- `rate_limit`
- `timeout`
- `context_limit`
- `invalid_output`
- `quality_failure`
- `tool_failure`

For transient provider failures, apply bounded retries with exponential backoff and jitter where supported, then use the configured fallback model. For invalid structured output, retry with schema feedback and a bounded attempt count. For quality failures, create a repair cycle; do not treat them as provider failures.

Each task execution policy should define:
- Primary model and reasoning level.
- Fallback model and reasoning level.
- Maximum retries per failure class.
- Timeout and context budget where supported.
- Checkpoint/resume behavior.
- Escalation conditions.
- Human approval requirements.

Never retry indefinitely. Preserve task state, logs, changed-file list, test evidence, and Git state so a safe retry can resume rather than blindly restart.

### 7. Control concurrency and isolation

Dispatch only tasks whose hard dependencies are satisfied and whose resource constraints permit execution.

Use:
- Configurable worker/concurrency limits.
- Provider/model rate-limit awareness.
- Per-task context isolation.
- Git worktrees or equivalent isolated workspaces for parallel code changes.
- Explicit file/resource ownership for collision-prone areas.
- Locks for shared migrations, generated files, release configuration, and other exclusive resources.
- Integration checkpoints and contract tests.

Do not lock broad directories when narrower ownership boundaries are possible. Avoid assigning concurrent tasks that modify the same files unless the overlap is deliberate and coordinated.

Do not maximize concurrency beyond practical capacity, rate limits, review bandwidth, or integration safety.

### 8. Deferred Issue Management

Minor issues must be captured, not silently ignored, and should not automatically interrupt productive work.

Classify discovered issues by severity, impact, scope, and risk:
- `critical`: immediate stop/escalation; security, data integrity, severe outage, or critical business correctness.
- `high`: resolve before task completion when it materially affects functionality, safety, or acceptance.
- `medium`: create a tracked issue; schedule according to impact and dependencies.
- `low`: normally defer and batch.
- `informational`: record only when useful.

For low-severity issues:
1. Record a concise description and evidence.
2. Link to the originating task, commit, module, and affected files when known.
3. Deduplicate by root cause and affected behavior.
4. Group related issues by module, root cause, or compatible remediation.
5. Estimate effort and recommend a resolution.
6. Add to a separate Deferred Issue Backlog.
7. Continue the main task if acceptance criteria remain satisfied and no safety/correctness issue is hidden.

Do not group unrelated issues merely because they are minor. Do not defer an issue that invalidates acceptance criteria, creates a security/data-integrity risk, blocks a dependent task, or makes the implementation unsafe.

Re-evaluate deferred issues at stable checkpoints, before touching the same module again, when a batch threshold is reached, or when impact changes. Promote an issue immediately if severity increases.

A task may be marked done with deferred low-severity issues only if:
- All task acceptance criteria pass.
- No unresolved critical/high issue remains.
- Deferred issues are recorded and linked.
- Reviewer explicitly accepts the known limitations.

### 9. Quality gates and lifecycle

Recommended lifecycle:
`draft -> ready -> assigned -> in_progress -> review -> qa -> integration -> done`

Additional states:
`blocked`, `needs_rework`, `retrying`, `failed`, `cancelled`.

Do not force every task through every stage. Apply gates appropriate to task type and risk.

Completion evidence should include as relevant:
- Build/lint/typecheck results.
- Unit, integration, contract, end-to-end, performance, and security test results.
- Reviewer findings and disposition.
- Changed files and commit/PR references.
- Known limitations and deferred issues.

A task is not done merely because an agent says it is done.

### 10. Security and command permissions

Classify commands:
- `safe_read`: read-only inspection, status, diff, logs.
- `controlled_write`: package installation, code/config changes, local migrations, test execution with side effects.
- `dangerous`: destructive data operations, production changes, secret exposure, force push, irreversible migrations, broad deletion.

Follow the project's configured permissions and the user's approval policy. Never infer permission from the model choice. Ask for approval before dangerous or irreversible operations unless an explicit, applicable authorization already exists.

Do not place secrets in tickets, prompts, logs, exports, or evidence. Reference secret names/secret-manager paths only.

### 11. Canonical task schema and platform portability

The canonical backlog is platform-neutral. Do not embed provider-specific model names in the task's core fields.

Use the JSON Schema in `../schemas/task.schema.json` as the validation baseline. Preserve:
- Stable internal task IDs.
- Separate `external_id` and platform identifier.
- Requirement traceability.
- Parent/epic relationships.
- Dependencies and dependency types.
- Acceptance criteria and definition of done.
- Estimates, priority, labels, status.
- Deliverables, evidence, and issue links.

Keep provider/model execution configuration in a separate execution manifest. Keep platform-specific mappings in adapters.

For OpenProject/Jira export:
- Map canonical fields to native fields without changing task meaning.
- Preserve stable IDs in a dedicated custom field or external reference.
- Map relations explicitly (precedes/follows/blocks/relates-to) where supported.
- Do not assume every platform supports every custom field or relation.
- Produce a mapping report for unsupported fields.
- Make imports/exports idempotent where possible; do not create duplicate work packages on repeated sync.
- Keep credentials out of generated files and logs.

### 12. Required outputs

For `full`, produce:
1. `specification.md`
2. `decisions/` (only consequential ADRs)
3. `contracts/` (API/event/schema contracts as applicable)
4. `backlog/tasks.json` (canonical task records)
5. `backlog/tasks.md` (human-readable backlog)
6. `backlog/dependencies.mmd` or Mermaid DAG in Markdown
7. `backlog/execution-waves.md`
8. `backlog/deferred-issues.json` (if issues are found)
9. `execution/model-routing.md`
10. `execution/manifest.example.yaml`
11. `reports/parallelism-and-risk.md`
12. `reports/export-mapping.md` when an external platform is targeted.

Do not create empty artifacts just to satisfy the list. Explain omissions.

### 13. Final self-review

Before presenting results, verify:
- Requirements are traceable to tasks.
- Every task has clear outcome, scope, inputs, outputs, and acceptance criteria.
- Every hard dependency is justified.
- No circular dependency exists.
- Parallel tasks have clear ownership and contracts.
- Shared-file and migration collisions are addressed.
- Model routing and fallback are explicit but separate from task content.
- Retry and recovery are bounded.
- Deferred issues are captured and correctly classified.
- Security and approval boundaries are respected.
- Export fields are portable and versioned.
- Estimates and parallelism claims are not fabricated.

Report unresolved questions and assumptions prominently. Do not silently make consequential decisions.

## Output style

Be concise but implementation-ready. Prefer tables, stable IDs, JSON/YAML examples, and Mermaid diagrams. Avoid generic advice and vague tickets. Do not generate an enormous backlog when a smaller set of cohesive tasks is safer and more efficient.
