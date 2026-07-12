# Pi / OMP Coding Agent

Axiom installs into [Pi](https://pi.dev/) and OMP as a first-class plugin package:
skills, agents, commands, and a TypeScript runtime extension (session + tool
hooks). Pi also still accepts the skills-native path and a `pi install` of this
repo; prefer the generated package when you want agents and a single link step.

## What You Get

From `omp plugin link ./axiom-omp` (the generated package):

- **27 domain skill routers** – the full <!--ax:skills-->261<!--/ax--> skills load on demand under them
- **41 specialist agents** – OMP task agents (Claude-only frontmatter stripped; tools lowercased; `autoloadSkills` instead of Claude `skills`)
- **15 `/axiom-*` commands** – same workflows as Claude Code / Pi
- **Runtime extension** – session ground truth, Swift write guardrails, crash-file routing, bash skill hints

Coverage spans:

- **SwiftUI** – layout, navigation, animations, performance, architecture, debugging
- **Data** – SwiftData, Core Data, GRDB, CloudKit, migrations, Codable
- **Concurrency** – Swift 6, actors, Sendable, async/await, synchronization
- **Performance** – memory leaks, profiling, energy, Instruments workflows
- **Networking** – URLSession, Network.framework, connection diagnostics
- **Build** – Xcode debugging, code signing, build optimization, SPM
- **Integration** – StoreKit, widgets, push notifications, camera, contacts, haptics
- **Apple Intelligence** – Foundation Models, on-device AI, CoreML
- **Accessibility** – VoiceOver, Dynamic Type, WCAG compliance

Pi/OMP keep only the 27 router *descriptions* in context and load each skill's full instructions — and the <!--ax:skills-->261<!--/ax--> skills beneath them — on demand ([progressive disclosure](https://pi.dev/docs/latest/skills)).

## Prerequisites

- **OMP** (preferred for the first-class package) or **Pi**
- **git** and **Node.js 18+** (to build the package from a checkout)
- Optional: **git** only if you use `pi install git:…` for the skills+extension path

## Installation

### OMP plugin link (recommended)

From a local Axiom checkout:

```bash
git clone https://github.com/CharlesWiltgen/Axiom.git
cd Axiom
npm run build:omp
omp plugin link ./axiom-omp
```

That links the self-contained package at `./axiom-omp` — skills, agents,
commands, binaries, and the runtime extension (`omp.extensions` →
`./src/index.ts`). Package-manager installs that load the package through npm
(or an equivalent path/link that resolves `package.json#omp.extensions`) also
deliver the runtime.

Reload plugins by restarting OMP/Pi so the link is picked up.

:::: tip Verifying Installation
List plugins with `omp plugin list`. Inside the agent, type `/` — you should see
`/axiom-*` commands and skill routers. Agents are available to the task-agent
runtime from the package's `agents/` directory.
::::

### Marketplace install (content only)

This repo ships an OMP marketplace catalog at `.omp-plugin/marketplace.json`
that publishes **axiom** from `./axiom-omp` (version kept in lockstep with
Claude releases).

```bash
omp plugin marketplace add CharlesWiltgen/Axiom
omp plugin install axiom@axiom-marketplace
```

**Marketplace install is content-only:** it delivers skills, agents, and
commands. Marketplace does **not** load `package.json#omp.extensions`, so the
TypeScript runtime (session ground truth, Swift write guardrails, crash-file
routing, bash skill hints) is **not** activated by marketplace install alone.

If you need the runtime hooks, use one of:

```bash
# local checkout (recommended for full package)
npm run build:omp
omp plugin link ./axiom-omp
```

…or a Git/npm link/install path that goes through the package manager and
therefore resolves `omp.extensions`. Always run `npm run build:omp` before
publishing or tagging so `./axiom-omp` exists and matches the catalog version.

### pi install (skills + extension, no generated agents tree)

```bash
pi install git:github.com/CharlesWiltgen/Axiom
```

Pi clones the repo, reads the root `pi` manifest (`pi.skills` +
`pi.extensions`), and loads the **27 skill routers** plus the **axiom-pi**
extension (commands + hooks). There is no build step for this path (Pi runs the
extension TypeScript directly). This path does **not** install the transformed
OMP agents tree — use `omp plugin link ./axiom-omp` for that.

For the current project only:

```bash
pi install git:github.com/CharlesWiltgen/Axiom -l
```

### npx skills (skills only)

```bash
npx skills add CharlesWiltgen/Axiom -a pi -g
```

This installs the **27 skill routers only** — no commands, hooks, or agents.
Reach for it when you want one cross-agent skills workflow. To add
commands/hooks on top without the full OMP package, see
[Commands and Hooks](#commands-and-hooks).

### Manual (skills path only)

```bash
cd ~ && git clone https://github.com/CharlesWiltgen/Axiom.git
pi --skill ~/Axiom/.claude-plugin/plugins/axiom/skills
```

…or permanently in Pi settings:

```json
{
  "skills": ["~/Axiom/.claude-plugin/plugins/axiom/skills"]
}
```

## Commands and Hooks

The OMP package (via `omp plugin link` or another package-manager install that
loads `omp.extensions`) and `pi install` both include the runtime extension. It
adds:

- **Commands** – `/axiom-fix-build`, `/axiom-audit <area>`, `/axiom-health-check`,
  `/axiom-analyze-crash`, `/axiom-profile`, `/axiom-console`, `/axiom-ui`, and 8
  more. Each triggers the matching skill inline.
- **Session ground truth** (`before_agent_start`) – injects the iOS/Xcode version
  rules and lists which Axiom tools are on your `PATH`. Gated to Apple projects;
  override with `AXIOM_SESSION_CONTEXT=always|never`.
- **Swift write guardrails** (`tool_result`) – on `write`/`edit` of `.swift`
  files, flags `@State` without an access level and to-many `@Relationship`
  properties missing `= []`. Does **not** run `swiftformat` or any formatter on
  write (format-on-save was retired as agentically hazardous).
- **Crash-file routing** (`tool_call`) – when a `.ips`/`.crash`/`.xccrashpoint`
  path is about to be read, suggests the right `xcsym` command first.
- **Bash skill hints** (`tool_result`) – surfaces skill suggestions from known
  iOS error signatures in command output.

Marketplace install alone does **not** load this extension. If you used
marketplace, `npx skills`, or the manual skills path only, add the runtime by
linking the generated package (`omp plugin link ./axiom-omp`) or symlinking
`axiom-pi/`:

```bash
ln -s ~/Axiom/axiom-pi ~/.pi/agent/extensions/axiom-pi
```

## Built-in Tools (xclog, xcsym, xcui, xcprof)

Axiom ships four command-line tools — `xclog` (console capture), `xcsym` (crash
symbolication), `xcui` (simulator UI/accessibility), and `xcprof` (performance
traces). They're prebuilt binaries. The OMP package copies them under
`axiom-omp/bin/`; no install method puts them on your `PATH` automatically.
Symlink them:

```bash
# from a built package
ln -sf ~/Axiom/axiom-omp/bin/* /usr/local/bin/
# or from the Claude plugin tree
ln -sf ~/Axiom/.claude-plugin/plugins/axiom/bin/* /usr/local/bin/
```

## Usage

Skills activate automatically based on your questions. Just ask:

```
"I'm getting BUILD FAILED in Xcode"
"How do I fix Swift 6 concurrency errors?"
"My app has memory leaks"
"I need to add a database column safely"
```

Force a skill or command:

```
/skill:axiom-build
/axiom-fix-build
/axiom-audit memory
```

## Updating

```bash
cd ~/Axiom && git pull && npm run build:omp
omp plugin link ./axiom-omp   # re-link if needed, then restart OMP/Pi
pi update                     # if you used pi install
npx skills update             # if you used npx skills
```

For a marketplace install, re-run `omp plugin install axiom@axiom-marketplace`
(after `omp plugin marketplace add CharlesWiltgen/Axiom` if needed), then restart
the agent. Remember marketplace remains content-only — re-link `./axiom-omp` if
you also need the runtime.

## Removing / Uninstall

```bash
# linked / package-manager install of the generated package
omp plugin uninstall axiom-omp

# marketplace install
omp plugin uninstall axiom@axiom-marketplace

# other install paths
pi remove git:github.com/CharlesWiltgen/Axiom   # if you used pi install
npx skills remove -a pi -g                       # if you used npx skills
```

After uninstall, restart the agent so the package disappears from `/`
completions.

## Differences from Claude Code

| Feature | Claude Code | OMP / Pi |
|---------|-------------|----------|
| Skills | Full catalog | 27 routers — the full <!--ax:skills-->261<!--/ax--> skills, loaded on demand |
| Agents | <!--ax:agents-->41<!--/ax--> autonomous auditors | <!--ax:agents-->41<!--/ax--> via `omp plugin link ./axiom-omp` or marketplace (content-only); not via plain `pi install` |
| Commands | <!--ax:commands-->15<!--/ax--> `/axiom:*` commands | `/axiom-*` — included with the OMP package or `pi install` |
| Hooks | Session + tool hooks | Via `omp plugin link` / package-manager path (`omp.extensions`); **not** via marketplace |
| Built-in tools | Bundled on the plugin's PATH | Symlink from `axiom-omp/bin` (see above) |
| Installation | `/plugin marketplace add` | `omp plugin link ./axiom-omp` (recommended); marketplace is content-only |

## Troubleshooting

### Skills or commands not appearing

- Confirm you ran `npm run build:omp` and `omp plugin link ./axiom-omp`.
- Restart the agent after linking or installing.
- Run `omp plugin list` / `pi list` to see what's installed.
- If only skills are missing under Pi, confirm the skills path or that you linked the full package rather than skills-only `npx skills`.

### Runtime hooks not firing after marketplace install

Expected: marketplace does not load `omp.extensions`. Run
`omp plugin link ./axiom-omp` (or another package-manager install of the
generated package), then restart.

### Agents missing under Pi

Plain `pi install` does not install the transformed agents tree. Use
`omp plugin link ./axiom-omp` (or marketplace for agents **without** the runtime).

### A skill's instructions never load

Name the skill explicitly with `/skill:axiom-<name>`.

## Also Available

- **[Claude Code](/start/install)** – Full Axiom experience with <!--ax:agents-->41<!--/ax--> autonomous agents and <!--ax:commands-->15<!--/ax--> commands
- **[Codex Plugin](/start/codex-install)** – Native skills for the OpenAI Codex CLI, web app, and IDE extensions
- **[MCP Server](/start/mcp-install)** – Skills in VS Code, Cursor, Gemini CLI, and any MCP-compatible tool
- **[Xcode Integration](/start/xcode-setup)** – Direct Xcode MCP bridge for in-editor assistance
