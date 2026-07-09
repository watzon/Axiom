---
name: axiom-command-run-tests
description: Run XCUITests and parse results using the test-runner specialist workflow
license: MIT
---
## Codex invocation

This preserves Axiom's `run-tests` command workflow for Codex. Invoke it as `$axiom-command-run-tests`. Treat any text after the skill mention as this workflow's command arguments.

## Converted agent dispatch

Axiom custom agents are sibling Codex skills. When the workflow says to launch one, read and follow the linked skill in the current session. Use Codex subagents only when parallelism materially helps.

- `test-runner` → [`$axiom-run-tests`](../axiom-run-tests/SKILL.md)



# Run Tests Command

Runs XCUITests using the test-runner agent.

## Usage

```
$axiom-command-run-tests [scheme] [target]
```

## Examples

```
$axiom-command-run-tests
$axiom-command-run-tests MyAppUITests
$axiom-command-run-tests MyAppUITests LoginTests
$axiom-command-run-tests MyAppUITests LoginTests/testLoginWithValidCredentials
```

## Instructions

Launch the test-runner agent to:

1. **Discover schemes** if not provided
2. **Run tests** with the specified scheme/target
3. **Parse results** using xcresulttool
4. **Export failure attachments** (screenshots, videos)
5. **Provide analysis** with actionable fixes
