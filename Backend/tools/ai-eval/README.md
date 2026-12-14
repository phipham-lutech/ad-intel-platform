# ai-eval

Harness for the `EVALUATION_EXPLAIN` purpose (AI-003). It builds Evidence Packs, runs each through the real prompt,
gateway and verifier, and reports per `prompt_version`.

## The case set is synthetic

There are no real historical Evaluations yet. `src/cases.ts` derives 42 cases from the hand-checked golden fixtures in
`contracts/fixtures` (15 Evaluations, plus low-Data-Trust and thin-data variants). Every case carries `synthetic: true`
and every report repeats it. The reference Label of a variant comes from `src/reference-label.ts`, which implements
spec 7.5 on its own and is tested to reproduce all 15 fixture Labels.

The set shows that the harness and the verifier work. It says nothing about how a model does on real campaigns: rerun
it on at least 30 real historical Evaluations with a live provider before trusting any rate in a report.

## Run

```sh
pnpm ai:eval                      # fake provider, no network, writes reports/<prompt_version>.fake.json
pnpm ai:eval -- --limit 10        # first 10 cases
```

The fake provider replays a grounded answer built from the pack and injects a fixed plan of faults (invented number,
forbidden scale, malformed JSON) so the counters have something to count. Its figures describe the harness only.

Live run, which spends money and needs the model ids and prices stated explicitly:

```sh
export GEMINI_API_KEY=... OPENAI_API_KEY=...
export LLM_GATEWAY_CONFIG_JSON='{"purposes":{...},"pricing":{...}}'
pnpm ai:eval -- --provider live --budget-usd 2
```

`--out <dir>` changes where reports go (default `reports/`, git-ignored). The exit code is 1 when a passed answer
raises the budget where the rules forbid it; that count must always be 0.

## What a report holds

Per `prompt_version`: cases, passed, rejected, errors; verifier pass and reject rate; first-pass and retry rate; share
of passed answers whose verdict fits the reference Label; counter-evidence rate; forbidden-scale violations;
rejection reasons by verifier code; cost, tokens and latency; and the same counts per Label.
