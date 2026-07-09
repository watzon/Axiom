---
name: axiom-command-fix-build
description: >-
  Diagnose and fix Xcode build failures (uses the build-fixer specialist
  workflow)
license: MIT
---
## Codex invocation

This preserves Axiom's `fix-build` command workflow for Codex. Invoke it as `$axiom-command-fix-build`. Treat any text after the skill mention as this workflow's command arguments.

## Converted agent dispatch

Axiom custom agents are sibling Codex skills. When the workflow says to launch one, read and follow the linked skill in the current session. Use Codex subagents only when parallelism materially helps.

- `build-fixer` → [`$axiom-fix-build`](../axiom-fix-build/SKILL.md)



# Fix Build Issues

Launches the **build-fixer** agent to diagnose and fix Xcode build failures using environment-first diagnostics.

## What It Does

The agent will:
1. Check for zombie xcodebuild processes
2. Verify Derived Data size
3. Check simulator state
4. Apply appropriate fixes automatically
5. Verify the fixes worked

## Prefer Natural Language?

You can also trigger this agent by saying:
- "My build is failing"
- "BUILD FAILED but no error details"
- "Xcode says 'No such module'"
- "Getting 'Unable to boot simulator' error"
