# Parallel-First Engineering Skill

Claude Code skill for specification generation, parallel-first task decomposition, model routing recommendations, execution controls, deferred issue batching, and portable backlog export.

## Install in a repository

Copy the `parallel-first-engineering/` directory into your project:

```text
your-project/
└── .claude/
    └── skills/
        └── parallel-first-engineering/
            ├── SKILL.md
            ├── schemas/
            │   └── task.schema.json
            ├── examples/
            │   └── execution-manifest.example.yaml
            └── references/
```

Project-level skills are available to Claude Code in that repository. For a personal skill shared across repositories, install under `~/.claude/skills/parallel-first-engineering/` instead.

## Use with Claude Code

Open Claude Code at the project root, then invoke:

```text
/parallel-first-engineering
```

Or ask naturally:

```text
Use the parallel-first-engineering skill in full mode.
Inspect this repository and the attached requirements.
Create an implementation-ready specification, ADRs only where necessary,
canonical task JSON, dependency DAG, execution waves, model-routing proposal,
and a deferred-issue backlog. Optimize safe parallelism and validate tasks
against the included JSON Schema. Do not modify application source code.
```

### Useful commands/prompts

**Analyze only**
```text
Use parallel-first-engineering in analyze mode. Inspect the repository and
report confirmed architecture, constraints, assumptions, and open questions.
Do not create files.
```

**Generate specification and tasks**
```text
Use parallel-first-engineering in full mode. Requirements are in docs/requirements/.
Write outputs under docs/engineering/plan/. Maximize safe parallelism.
```

**Optimize an existing backlog**
```text
Use parallel-first-engineering in optimize mode. Review docs/engineering/plan/backlog/.
Remove unjustified dependencies, identify shared-file collisions, improve task boundaries,
and regenerate the DAG and execution waves. Preserve stable task IDs where possible.
```

**Export for OpenProject**
```text
Use parallel-first-engineering in export mode. Convert the canonical backlog to an
OpenProject import-ready format. First inspect the target OpenProject version and supported
import/API fields. Preserve internal IDs, relationships, acceptance criteria, and labels.
Report fields that cannot be mapped. Do not create or update remote work packages without approval.
```

**Process deferred issues**
```text
Use parallel-first-engineering to triage the discovered issues. Keep critical/high issues
on the immediate path. Deduplicate and group low-severity issues into a deferred backlog.
Do not change source code yet.
```

## Model selection

The skill describes a preferred routing policy, not a mechanism that can force Claude Code to use a particular model for every sub-agent. Configure model selection using the Claude Code features and settings available in your installed version. Check current model identifiers and supported effort levels; do not assume labels in the example YAML are accepted API identifiers.

The execution manifest is a policy/example for an orchestrator. It does not itself implement model switching, retries, concurrency, locks, or remote task-platform synchronization.

## Important implementation boundary

A Claude Code skill provides reusable instructions and workflows. It is not, by itself, a runtime scheduler or integration service. To enforce parallel dispatch, model fallback, Git worktrees, command permissions, OpenProject synchronization, retries, and telemetry, implement or connect the corresponding tools/hooks/orchestrator. The skill tells Claude how to plan and use those mechanisms when they exist, and how to report limitations when they do not.

## Recommended first run

1. Install the skill in `.claude/skills/`.
2. Commit it so the team shares the same instructions.
3. Run `analyze` mode first; review the repository assumptions.
4. Run `full` mode on one bounded feature.
5. Validate generated `tasks.json` against `schemas/task.schema.json`.
6. Review dependency graph and task ownership manually.
7. Only then connect export/synchronization to OpenProject.

## Files

- `SKILL.md`: main skill instructions and workflow.
- `schemas/task.schema.json`: portable canonical task schema.
- `examples/execution-manifest.example.yaml`: example model and execution policy.
