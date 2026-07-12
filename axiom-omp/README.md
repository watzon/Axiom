# axiom-omp

Axiom for [OMP / Pi](https://pi.dev/) — a first-class linked plugin package with
skills, agents, commands, binaries, and the ExtensionAPI runtime.

## Contents

| Component | Count |
|-----------|------:|
| Skills (top-level) | 27 |
| Agents | 41 |
| Commands | 15 |
| Binaries | 4 |

## Install

From a checkout of this monorepo:

```bash
omp plugin link ./axiom-omp
```

Legacy Pi package discovery also works via the `pi` manifest field
(`pi.extensions` + `pi.skills`).

## Develop

```bash
cd axiom-omp
npm install
npm run typecheck
npm test
```

This package is **generated** by `scripts/build-omp.ts`. Do not edit
`axiom-omp/` by hand — change the Claude canonical plugin, `axiom-pi`
runtime modules, or `scripts/templates/omp-index.ts`, then regenerate.

## Version

`27.0.0-beta.18` (from `.claude-plugin/plugins/axiom/claude-code.json`).
