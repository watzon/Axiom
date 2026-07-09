---
name: axiom-command-test-simulator
description: Launch simulator testing agent for test scenarios and visual verification
license: MIT
---
## Codex invocation

This preserves Axiom's `test-simulator` command workflow for Codex. Invoke it as `$axiom-command-test-simulator`. Treat any text after the skill mention as this workflow's command arguments.

## Converted agent dispatch

Axiom custom agents are sibling Codex skills. When the workflow says to launch one, read and follow the linked skill in the current session. Use Codex subagents only when parallelism materially helps.

- `simulator-tester` → [`$axiom-test-simulator`](../axiom-test-simulator/SKILL.md)



# Simulator Testing Agent

Launches the **simulator-tester** agent for automated simulator testing with visual verification.

## What It Does

The agent will:
1. Check simulator state and boot if needed
2. Set up test scenarios (location, permissions, push notifications)
3. Capture screenshots and video
4. Monitor logs for crashes/errors
5. Analyze results and provide clear reports

## Capabilities

- **Screenshot capture** for visual debugging
- **Video recording** for complex workflows
- **Location simulation** for GPS-based features
- **Push notification testing** without a server
- **Permission management** without manual tapping
- **Deep link navigation** to specific screens
- **Status bar override** for clean screenshots
- **Log analysis** for crash detection

## Common Scenarios

**Visual Verification**:
```bash
$axiom-command-test-simulator
```
"Take a screenshot to verify the login button fix"

**Location Testing**:
```bash
$axiom-command-test-simulator
```
"Set location to San Francisco and test the map feature"

**Push Notifications**:
```bash
$axiom-command-test-simulator
```
"Send a test push notification and screenshot the result"

**Permission Flows**:
```bash
$axiom-command-test-simulator
```
"Test the camera permission dialog"

## Prefer Natural Language?

Instead of using this command, you can simply say:
- "Can you take a screenshot of the app?"
- "Test my app with location simulation"
- "Check if the push notification handling works"
- "Navigate to Settings and take a screenshot"
- "Record a video of the app running"

The simulator-tester agent will automatically trigger.

## Quick Screenshot

For just a quick screenshot without full testing, use:
```bash
$axiom-command-screenshot
```
