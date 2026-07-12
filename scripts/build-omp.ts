#!/usr/bin/env node
/**
 * Generate the first-class `axiom-omp` package for Pi / OMP.
 *
 * Sources:
 *   - `.claude-plugin/plugins/axiom/{skills,agents,commands,bin}` (canonical)
 *   - `axiom-pi/src` (ExtensionAPI runtime + tests, excluding Pi-only index)
 *   - `scripts/templates/omp-index.ts` (OMP array-shaped systemPrompt adapter)
 *
 * Output is self-contained under `axiom-omp/` and installable via
 * `omp plugin link ./axiom-omp` (or the legacy Pi package manifest).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import {
  EXPECTED_OMP_COUNTS,
  OMP_CODING_AGENT_PACKAGE,
  OMP_CODING_AGENT_VERSION,
  createSkillInventory,
  rewriteOmpContent,
  rewriteOmpFrontmatterValue,
  transformAgentFrontmatter,
  transformCommandFrontmatter,
  validateSkillUris,
} from './omp-transform.js';

const __filename = fileURLToPath(import.meta.url);
const root = path.dirname(path.dirname(__filename));

const SOURCE_PLUGIN = path.join(root, '.claude-plugin/plugins/axiom');
const SOURCE_SKILLS = path.join(SOURCE_PLUGIN, 'skills');
const SOURCE_AGENTS = path.join(SOURCE_PLUGIN, 'agents');
const SOURCE_COMMANDS = path.join(SOURCE_PLUGIN, 'commands');
const SOURCE_BIN = path.join(SOURCE_PLUGIN, 'bin');
const SOURCE_RUNTIME = path.join(root, 'axiom-pi/src');
const SOURCE_OMP_INDEX = path.join(root, 'scripts/templates/omp-index.ts');
const SOURCE_PI_PKG = path.join(root, 'axiom-pi/package.json');
const SOURCE_PI_TSCONFIG = path.join(root, 'axiom-pi/tsconfig.json');
const SOURCE_LICENSE = path.join(root, 'LICENSE');
const SOURCE_CC_MANIFEST = path.join(SOURCE_PLUGIN, 'claude-code.json');

const OUTPUT_DIR = path.join(root, 'axiom-omp');
const OUTPUT_SKILLS = path.join(OUTPUT_DIR, 'skills');
const OUTPUT_AGENTS = path.join(OUTPUT_DIR, 'agents');
const OUTPUT_COMMANDS = path.join(OUTPUT_DIR, 'commands');
const OUTPUT_BIN = path.join(OUTPUT_DIR, 'bin');
const OUTPUT_SRC = path.join(OUTPUT_DIR, 'src');
const OUTPUT_PLUGIN_META = path.join(OUTPUT_DIR, '.claude-plugin');

// --- version / package metadata --------------------------------------------

const ccManifest = JSON.parse(fs.readFileSync(SOURCE_CC_MANIFEST, 'utf8')) as {
  name?: string;
  version: string;
  description?: string;
  author?: string;
  license?: string;
};
const version = ccManifest.version;
const description =
  ccManifest.description
  ?? 'Battle-tested skills, agents, commands, and tools for modern xOS development on OMP / Pi';

const piPkg = JSON.parse(fs.readFileSync(SOURCE_PI_PKG, 'utf8')) as {
  devDependencies?: Record<string, string>;
  engines?: Record<string, string>;
  repository?: Record<string, string>;
  homepage?: string;
  bugs?: Record<string, string>;
  author?: string;
};

// --- clean output ----------------------------------------------------------

if (fs.existsSync(OUTPUT_DIR)) {
  fs.rmSync(OUTPUT_DIR, { recursive: true, force: true });
}
fs.mkdirSync(OUTPUT_SKILLS, { recursive: true });
fs.mkdirSync(OUTPUT_AGENTS, { recursive: true });
fs.mkdirSync(OUTPUT_COMMANDS, { recursive: true });
fs.mkdirSync(OUTPUT_BIN, { recursive: true });
fs.mkdirSync(OUTPUT_SRC, { recursive: true });
fs.mkdirSync(OUTPUT_PLUGIN_META, { recursive: true });

// --- skill inventory (for nested skill:// resolution) ----------------------

function listTopLevelSkills(skillsRoot: string): string[] {
  return fs.readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function buildChildRouterEntries(skillsRoot: string): Array<[string, string]> {
  /** @type {Array<[string, string]>} */
  const entries: Array<[string, string]> = [];
  for (const router of listTopLevelSkills(skillsRoot)) {
    const refsDir = path.join(skillsRoot, router, 'skills');
    if (!fs.existsSync(refsDir)) continue;
    for (const entry of fs.readdirSync(refsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      const child = entry.name.replace(/\.md$/, '');
      entries.push([child, router]);
    }
  }
  return entries;
}

const topLevelSkills = listTopLevelSkills(SOURCE_SKILLS);
const childRouterEntries = buildChildRouterEntries(SOURCE_SKILLS);
const skillInventory = createSkillInventory(topLevelSkills, childRouterEntries);

// Prefer explicit health-check auditor names for spawns allowlists. Any agent
// that declares Agent/Task but is not health-check still gets `*` (tested).
const spawnableAgents = fs.readdirSync(SOURCE_AGENTS)
  .filter((name) => name.endsWith('.md'))
  .map((name) => name.replace(/\.md$/, ''))
  .filter((name) => name !== 'health-check')
  .sort();

// --- helpers ---------------------------------------------------------------

function writeMarkdown(destPath: string, body: string, frontmatter: Record<string, unknown>): void {
  const rendered = matter.stringify(`${body.trim()}\n`, frontmatter);
  fs.writeFileSync(destPath, rendered);
}

function transformMarkdownTree(
  sourceDir: string,
  destDir: string,
  rewrite: (content: string) => string,
): number {
  fs.mkdirSync(destDir, { recursive: true });
  let files = 0;
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    const src = path.join(sourceDir, entry.name);
    const dest = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      files += transformMarkdownTree(src, dest, rewrite);
      continue;
    }
    if (!entry.isFile()) continue;
    if (entry.name.endsWith('.md')) {
      const raw = fs.readFileSync(src, 'utf8');
      const parsed = matter(raw);
      const body = rewrite(parsed.content);
      const frontmatter = rewriteOmpFrontmatterValue(
        parsed.data as Record<string, unknown>,
        { inventory: skillInventory },
      ) as Record<string, unknown>;
      writeMarkdown(dest, body, frontmatter);
    } else {
      fs.copyFileSync(src, dest);
    }
    files += 1;
  }
  return files;
}

function transformAgentFile(sourcePath: string, destPath: string, fallbackName: string): void {
  const raw = fs.readFileSync(sourcePath, 'utf8');
  const parsed = matter(raw);
  const frontmatter = transformAgentFrontmatter(
    parsed.data as Record<string, unknown>,
    fallbackName,
    { spawnableAgents, inventory: skillInventory },
  );
  const body = rewriteOmpContent(parsed.content, { inventory: skillInventory });
  writeMarkdown(destPath, body, frontmatter);
}

function transformCommandFile(sourcePath: string, destPath: string, fallbackName: string): void {
  const raw = fs.readFileSync(sourcePath, 'utf8');
  const parsed = matter(raw);
  const frontmatter = transformCommandFrontmatter(
    parsed.data as Record<string, unknown>,
    fallbackName,
    { inventory: skillInventory },
  );
  const body = rewriteOmpContent(parsed.content, {
    inventory: skillInventory,
    commandArguments: true,
  });
  writeMarkdown(destPath, body, frontmatter);
}

// --- skills (provider-rewritten tree) --------------------------------------

let skillMarkdownFiles = 0;
for (const skillName of topLevelSkills) {
  const sourceSkillDir = path.join(SOURCE_SKILLS, skillName);
  const destSkillDir = path.join(OUTPUT_SKILLS, skillName);
  skillMarkdownFiles += transformMarkdownTree(
    sourceSkillDir,
    destSkillDir,
    (content) => rewriteOmpContent(content, { inventory: skillInventory }),
  );
}
const skillCount = topLevelSkills.length;

// --- agents ----------------------------------------------------------------

const agentFiles = fs.readdirSync(SOURCE_AGENTS)
  .filter((name) => name.endsWith('.md'))
  .sort();
let agentsCopied = 0;
for (const file of agentFiles) {
  const fallbackName = file.replace(/\.md$/, '');
  transformAgentFile(
    path.join(SOURCE_AGENTS, file),
    path.join(OUTPUT_AGENTS, file),
    fallbackName,
  );
  agentsCopied += 1;
}

// --- commands --------------------------------------------------------------

const commandFiles = fs.readdirSync(SOURCE_COMMANDS)
  .filter((name) => name.endsWith('.md'))
  .sort();
let commandsCopied = 0;
for (const file of commandFiles) {
  const fallbackName = file.replace(/\.md$/, '');
  transformCommandFile(
    path.join(SOURCE_COMMANDS, file),
    path.join(OUTPUT_COMMANDS, file),
    fallbackName,
  );
  commandsCopied += 1;
}

// --- binaries --------------------------------------------------------------

let binariesCopied = 0;
if (fs.existsSync(SOURCE_BIN)) {
  for (const entry of fs.readdirSync(SOURCE_BIN, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const src = path.join(SOURCE_BIN, entry.name);
    const dest = path.join(OUTPUT_BIN, entry.name);
    fs.copyFileSync(src, dest);
    fs.chmodSync(dest, fs.statSync(src).mode);
    binariesCopied += 1;
  }
}

// --- runtime (axiom-pi/src modules + dedicated OMP index adapter) ----------

let runtimeFiles = 0;
for (const entry of fs.readdirSync(SOURCE_RUNTIME, { withFileTypes: true })) {
  if (!entry.isFile()) continue;
  // Keep legacy Pi source unchanged: skip axiom-pi index; emit OMP adapter instead.
  if (entry.name === 'index.ts') continue;
  fs.copyFileSync(
    path.join(SOURCE_RUNTIME, entry.name),
    path.join(OUTPUT_SRC, entry.name),
  );
  runtimeFiles += 1;
}
if (!fs.existsSync(SOURCE_OMP_INDEX)) {
  console.error(`axiom-omp build failed: missing OMP entry template ${SOURCE_OMP_INDEX}`);
  process.exit(1);
}
fs.copyFileSync(SOURCE_OMP_INDEX, path.join(OUTPUT_SRC, 'index.ts'));
runtimeFiles += 1;

// --- package.json ----------------------------------------------------------

const piDevDeps = { ...(piPkg.devDependencies ?? {}) };
// Prefer current OMP package for types/typecheck; drop the legacy Pi package
// so the generated extension cannot typecheck against the wrong shapes.
delete piDevDeps['@earendil-works/pi-coding-agent'];
piDevDeps[OMP_CODING_AGENT_PACKAGE] = `^${OMP_CODING_AGENT_VERSION}`;
if (!piDevDeps['@types/node']) piDevDeps['@types/node'] = '^25.9.3';
if (!piDevDeps.typescript) piDevDeps.typescript = '^6.0.3';
if (!piDevDeps.vitest) piDevDeps.vitest = '^4.1.8';

const packageJson = {
  name: 'axiom-omp',
  version,
  private: true,
  type: 'module',
  description,
  omp: {
    extensions: ['./src/index.ts'],
    skills: ['./skills'],
  },
  // Legacy Pi discovery field retained for package scanners that only look at `pi`.
  pi: {
    extensions: ['./src/index.ts'],
    skills: ['./skills'],
  },
  files: [
    'src',
    'skills',
    'commands',
    'agents',
    'bin',
    'README.md',
    'LICENSE',
    '.claude-plugin',
  ],
  scripts: {
    typecheck: 'tsc --noEmit',
    test: 'vitest run',
    'test:watch': 'vitest',
  },
  keywords: [
    'omp',
    'pi',
    'pi-agent',
    'ios',
    'swift',
    'swiftui',
    'xcode',
    'axiom',
  ],
  author: piPkg.author ?? ccManifest.author ?? 'Charles Wiltgen',
  license: ccManifest.license ?? 'MIT',
  repository: piPkg.repository
    ? { ...piPkg.repository, directory: 'axiom-omp' }
    : {
        type: 'git',
        url: 'https://github.com/CharlesWiltgen/Axiom.git',
        directory: 'axiom-omp',
      },
  homepage: piPkg.homepage ?? 'https://charleswiltgen.github.io/Axiom/start/pi-install',
  bugs: piPkg.bugs ?? { url: 'https://github.com/CharlesWiltgen/Axiom/issues' },
  engines: piPkg.engines ?? { node: '>=18.0.0' },
  devDependencies: piDevDeps,
};

fs.writeFileSync(
  path.join(OUTPUT_DIR, 'package.json'),
  `${JSON.stringify(packageJson, null, 2)}\n`,
);


// --- tsconfig (no-emit typecheck) ------------------------------------------

if (fs.existsSync(SOURCE_PI_TSCONFIG)) {
  fs.copyFileSync(SOURCE_PI_TSCONFIG, path.join(OUTPUT_DIR, 'tsconfig.json'));
} else {
  fs.writeFileSync(
    path.join(OUTPUT_DIR, 'tsconfig.json'),
    `${JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'bundler',
        lib: ['ES2023'],
        types: ['node'],
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        allowImportingTsExtensions: true,
        verbatimModuleSyntax: true,
        esModuleInterop: true,
        forceConsistentCasingInFileNames: true,
      },
      include: ['src'],
    }, null, 2)}\n`,
  );
}

// --- LICENSE ---------------------------------------------------------------

if (fs.existsSync(SOURCE_LICENSE)) {
  fs.copyFileSync(SOURCE_LICENSE, path.join(OUTPUT_DIR, 'LICENSE'));
}

// --- README ----------------------------------------------------------------

const readme = `# axiom-omp

Axiom for [OMP / Pi](https://pi.dev/) — a first-class linked plugin package with
skills, agents, commands, binaries, and the ExtensionAPI runtime.

## Contents

| Component | Count |
|-----------|------:|
| Skills (top-level) | ${EXPECTED_OMP_COUNTS.skills} |
| Agents | ${EXPECTED_OMP_COUNTS.agents} |
| Commands | ${EXPECTED_OMP_COUNTS.commands} |
| Binaries | ${binariesCopied} |

## Install

From a checkout of this monorepo:

\`\`\`bash
omp plugin link ./axiom-omp
\`\`\`

Legacy Pi package discovery also works via the \`pi\` manifest field
(\`pi.extensions\` + \`pi.skills\`).

## Develop

\`\`\`bash
cd axiom-omp
npm install
npm run typecheck
npm test
\`\`\`

This package is **generated** by \`scripts/build-omp.ts\`. Do not edit
\`axiom-omp/\` by hand — change the Claude canonical plugin, \`axiom-pi\`
runtime modules, or \`scripts/templates/omp-index.ts\`, then regenerate.

## Version

\`${version}\` (from \`.claude-plugin/plugins/axiom/claude-code.json\`).
`;

fs.writeFileSync(path.join(OUTPUT_DIR, 'README.md'), readme);

// --- Claude/OMP-compatible plugin manifest (marketplace metadata) ----------

const pluginManifest = {
  name: 'axiom',
  version,
  description,
  author: {
    name: typeof packageJson.author === 'string' ? packageJson.author : 'Charles Wiltgen',
  },
  license: packageJson.license,
  homepage: packageJson.homepage,
  repository: typeof packageJson.repository === 'object'
    ? packageJson.repository.url
    : 'https://github.com/CharlesWiltgen/Axiom',
  skills: './skills/',
  agents: './agents/',
  commands: './commands/',
  keywords: packageJson.keywords,
};

fs.writeFileSync(
  path.join(OUTPUT_PLUGIN_META, 'plugin.json'),
  `${JSON.stringify(pluginManifest, null, 2)}\n`,
);

// --- assert expected counts + skill URI inventory --------------------------

const failures: string[] = [];
if (skillCount !== EXPECTED_OMP_COUNTS.skills) {
  failures.push(`skills: expected ${EXPECTED_OMP_COUNTS.skills}, got ${skillCount}`);
}
if (agentsCopied !== EXPECTED_OMP_COUNTS.agents) {
  failures.push(`agents: expected ${EXPECTED_OMP_COUNTS.agents}, got ${agentsCopied}`);
}
if (commandsCopied !== EXPECTED_OMP_COUNTS.commands) {
  failures.push(`commands: expected ${EXPECTED_OMP_COUNTS.commands}, got ${commandsCopied}`);
}

// Every emitted skill:// root/path must resolve against the inventory; no
// unsupported Claude invocation forms may remain in generated Markdown.
function scanGeneratedMarkdown(dir: string, relative = ''): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      scanGeneratedMarkdown(full, rel);
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const text = fs.readFileSync(full, 'utf8');
    if (/(?<!\w)\/skill\s+/.test(text)) {
      failures.push(`${rel}: unsupported Claude /skill <name> invocation remains`);
    }
    if (/\/axiom:/.test(text)) {
      failures.push(`${rel}: unsupported Claude /axiom: command form remains`);
    }
    const { ok, unresolved } = validateSkillUris(text, skillInventory);
    if (!ok) {
      failures.push(`${rel}: unresolved skill:// URIs: ${unresolved.join(', ')}`);
    }
  }
}
scanGeneratedMarkdown(OUTPUT_SKILLS, 'skills');
scanGeneratedMarkdown(OUTPUT_AGENTS, 'agents');
scanGeneratedMarkdown(OUTPUT_COMMANDS, 'commands');

if (failures.length > 0) {
  console.error('axiom-omp build failed:\n  - ' + failures.join('\n  - '));
  process.exit(1);
}

console.log(
  `axiom-omp built: ${skillCount} skills (${skillMarkdownFiles} md) + ${agentsCopied} agents + ${commandsCopied} commands + ${binariesCopied} binaries + ${runtimeFiles} runtime files, v${version}`,
);
