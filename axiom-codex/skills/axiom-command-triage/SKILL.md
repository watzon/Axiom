---
name: axiom-command-triage
description: >-
  Triage a corpus of production crashes/hangs from Sentry or App Store Connect —
  classify, cluster into families, and flag suspension/idle-runloop
  false-positives
license: MIT
---
## Codex invocation

This preserves Axiom's `triage` command workflow for Codex. Invoke it as `$axiom-command-triage`. Treat any text after the skill mention as this workflow's command arguments.

## Converted agent dispatch

Axiom custom agents are sibling Codex skills. When the workflow says to launch one, read and follow the linked skill in the current session. Use Codex subagents only when parallelism materially helps.

- `triage-analyzer` → [`$axiom-analyze-triage`](../axiom-analyze-triage/SKILL.md)



# Triage Production Crashes

Launches the **triage-analyzer** agent to pull grouped production issues from the named provider, classify and cluster them, and flag suspension/idle-runloop ANR false-positives — without hiding anything.

## Usage

```
$axiom-command-triage sentry
$axiom-command-triage asc
```

## What It Does

1. Fetches unresolved issues from the provider (Sentry token via `SENTRY_AUTH_TOKEN`; ASC via asc-mcp). Follows cursor pagination until the corpus is complete.
2. Normalizes each issue's latest event into NormalizedReport JSONL.
3. Runs `xcsym triage` to classify crashes + hangs, mechanically cluster by culprit signature, and apply noise rules.
4. Merges clusters into root-cause families and ranks by users affected.
5. Produces a report that demotes likely-noise issues with reasons — never drops them.

## Prefer Natural Language?

You can also trigger this agent with:
- "Triage my Sentry crashes"
- "What are the top crash families in production?"
- "Show me which issues to fix first from App Store Connect"
