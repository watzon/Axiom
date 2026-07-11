# OpenCode v2 Plugin

Axiom has a native [OpenCode v2](https://v2.opencode.ai/) plugin. It registers
the same canonical Apple-platform knowledge used by the Claude Code plugin,
translated into OpenCode's native skills, subagents, commands, tools, and
runtime hooks.

::: warning OpenCode v2 is in beta
The v2 plugin API can change before it becomes stable. Axiom pins the exact
`@opencode-ai/plugin` build it was tested against and will publish compatible
updates as OpenCode evolves.
:::

## Install

Add Axiom to a project `opencode.jsonc`, or to
`~/.config/opencode/opencode.jsonc` to make it available globally:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["axiom-opencode@27.0.0-beta.18"]
}
```

Restart OpenCode after changing an npm plugin version. OpenCode installs the
package and its production dependencies into its isolated plugin cache without
running package lifecycle scripts; Axiom's published package therefore already
contains all generated runtime assets.

## Verify

Check that the native plugin loaded:

```bash
opencode2 api get /api/plugin
```

The response should contain the plugin ID `axiom`. You can also inspect the
registered surfaces:

```bash
opencode2 api get /api/skill
opencode2 api get /api/agent
opencode2 api get /api/command
```

Representative entries are `axiom-build`, `build-fixer`, and
`axiom:fix-build`.

## What the plugin provides

| Surface | Native OpenCode v2 behavior |
|---|---|
| **<!--ax:routers-->27<!--/ax--> router skills** | Advertised to the model and loadable with the `skill` tool or `/axiom-*` |
| **<!--ax:skills-->261<!--/ax--> supporting skill documents** | Packaged beside their router and read on demand |
| **<!--ax:agents-->41<!--/ax--> specialist agents** | Registered as native `subagent` profiles; invoke with `@agent-name` or the `subagent` tool |
| **<!--ax:commands-->15<!--/ax--> commands** | Available with the same `/axiom:*` names used by Claude Code |
| **Four CLI tools** | `axiom_xclog`, `axiom_xcsym`, `axiom_xcui`, and `axiom_xcprof` wrap the bundled binaries |
| **Tool hooks** | Add crash-routing, Swift guardrail, and shell-error guidance to tool results |

Examples:

```text
/axiom:fix-build
/axiom:audit concurrency
@memory-auditor scan this project for retain cycles
/axiom-swiftui
```

The CLI wrappers accept the arguments that would normally follow the binary
name. For example, call `axiom_xcprof` with `args: ["doctor", "--human"]`.

## Hook behavior and v2 limitations

OpenCode's current v2 plugin contract exposes tool-before and tool-after hooks,
but not Claude Code's session-start, per-prompt, or subagent-start lifecycle
events. Axiom therefore implements only behavior the host supports reliably:

- After reading `.ips`, `.crash`, or `.xccrashpoint` content, suggest the
  `axiom_xcsym` path.
- After editing Swift, warn about unscoped `@State` and uninitialized to-many
  SwiftData relationships.
- After shell output, suggest the relevant Axiom skill for known error
  signatures.
- Give every Axiom subagent explicit guidance to load its relevant router skill.

These v2 hooks are advisory. They never turn a successful OpenCode tool call
into a failure. See the [hook support matrix](/hooks/) for cross-harness parity.

## Project development install

When working on Axiom itself, build the generated package first:

```bash
npm --prefix axiom-opencode ci --ignore-scripts
npm run build:opencode
```

Then point a test project's config at the built entrypoint:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/Axiom/axiom-opencode/dist/index.js"]
}
```

Run the repository-owned host smoke test with `npm run smoke:opencode`.

## Optional MCP-only installation

If you only want Axiom's client-neutral MCP catalog and tools, use the
[MCP server guide](/start/mcp-install) instead. The native OpenCode plugin does
not require the MCP server; it registers its knowledge and bundled CLI wrappers
directly.

## Update or remove

Change the package version in `plugins`, then restart OpenCode. To remove Axiom,
delete the package entry and restart. If loading fails, inspect
`~/.local/share/opencode/log/opencode.log` for the `axiom` plugin ID and package
resolution errors.
