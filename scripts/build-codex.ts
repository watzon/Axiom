#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import { CODEX_EXCLUDED_SUITES, isEmittableAgent } from './codex-exclude.js';
import {
  rewriteHookScriptForCodex,
  translateHooksToCodex,
  shouldCopyHookScript,
} from './codex-hooks.js';
import {
  agentDescriptionToSkillDescription,
  commandToSkillName,
  referencedAgentSkills,
  rewriteCodexContent,
  sanitizeCodexFrontmatter,
} from './codex-transform.js';

const __filename = fileURLToPath(import.meta.url);
const root = path.dirname(path.dirname(__filename));

const SOURCE_SKILLS = path.join(root, '.claude-plugin/plugins/axiom/skills');
const OUTPUT_DIR = path.join(root, 'axiom-codex');
const OUTPUT_SKILLS = path.join(OUTPUT_DIR, 'skills');
const OUTPUT_MANIFEST = path.join(OUTPUT_DIR, '.codex-plugin');

// Kept as a shared extension point for parity checks. The current list is empty:
// Codex ships every source router and rewrites provider-specific semantics.
const EXCLUDE_SKILLS = new Set(CODEX_EXCLUDED_SUITES);

// Read version from Claude Code manifest
const ccManifest = JSON.parse(
  fs.readFileSync(path.join(root, '.claude-plugin/plugins/axiom/claude-code.json'), 'utf8')
);
const version = ccManifest.version;

// Clean and recreate output
if (fs.existsSync(OUTPUT_DIR)) {
  fs.rmSync(OUTPUT_DIR, { recursive: true });
}
fs.mkdirSync(OUTPUT_SKILLS, { recursive: true });
fs.mkdirSync(OUTPUT_MANIFEST, { recursive: true });

// Parse SKILL.md frontmatter via gray-matter (shared with axiom-mcp)
function parseFrontmatter(content: string): Record<string, string> {
  const { data } = matter(content);
  return data as Record<string, string>;
}

// Known casing for iOS/Apple terms
const CASE_MAP: Record<string, string> = {
  swiftui: 'SwiftUI', swiftdata: 'SwiftData', coredata: 'CoreData',
  cloudkit: 'CloudKit', storekit: 'StoreKit', spritekit: 'SpriteKit',
  scenekit: 'SceneKit', realitykit: 'RealityKit', uikit: 'UIKit',
  appkit: 'AppKit', mapkit: 'MapKit', eventkit: 'EventKit',
  textkit: 'TextKit', metalkit: 'MetalKit', cryptokit: 'CryptoKit',
  lldb: 'LLDB', grdb: 'GRDB', ios: 'iOS', tvos: 'tvOS',
  iap: 'IAP', icloud: 'iCloud', hig: 'HIG', ux: 'UX',
  sf: 'SF', mcp: 'MCP', asc: 'ASC', tdd: 'TDD',
  ref: 'Reference', diag: 'Diagnostics', objc: 'Obj-C',
  avfoundation: 'AVFoundation', xctest: 'XCTest', xctrace: 'xctrace',
  xclog: 'xclog', sqlitedata: 'SQLiteData', metrickit: 'MetricKit',
  alarmkit: 'AlarmKit', shazamkit: 'ShazamKit', musickit: 'MusicKit',
  carplay: 'CarPlay', haptics: 'Haptics',
};

// Derive display name: "axiom-swiftui-performance" → "SwiftUI Performance"
function toDisplayName(skillName: string): string {
  return skillName
    .replace(/^axiom-/, '')
    .split('-')
    .map(w => CASE_MAP[w] || w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

// Derive short_description from full description
function toShortDescription(description: string): string {
  // Strip "Use when" / "Use for" prefix
  let short = description.replace(/^Use (?:when|for)\s*/i, '');
  // Take up to first period, em dash, or " - " delimiter — but only if we'd keep 20+ chars
  const end = short.search(/\.\s|—|\s-\s/);
  if (end >= 20) short = short.slice(0, end);
  if (short.length > 120) short = short.slice(0, 117) + '...';
  // Escape for YAML double-quoted string (backslashes first, then quotes) and trim
  short = short.replace(/\\/g, '\\\\').replace(/"/g, '\\"').trim();
  return short.charAt(0).toUpperCase() + short.slice(1);
}

function writeOpenAiYaml(
  destDir: string,
  skillName: string,
  description: string,
  allowImplicitInvocation: boolean,
): void {
  const agentsDir = path.join(destDir, 'agents');
  fs.mkdirSync(agentsDir, { recursive: true });
  const yaml = [
    'interface:',
    `  display_name: "${toDisplayName(skillName)}"`,
    `  short_description: "${toShortDescription(description)}"`,
    'policy:',
    `  allow_implicit_invocation: ${allowImplicitInvocation}`,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(agentsDir, 'openai.yaml'), yaml);
}

function writeSkillMarkdown(
  destDir: string,
  body: string,
  frontmatter: Record<string, unknown>,
): void {
  const rendered = matter.stringify(`${body.trim()}\n`, frontmatter);
  fs.writeFileSync(path.join(destDir, 'SKILL.md'), rendered);
}

function copySupportTree(
  sourceDir: string,
  destDir: string,
  transformMarkdown: (content: string) => string,
): void {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    const source = path.join(sourceDir, entry.name);
    const dest = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copySupportTree(source, dest, transformMarkdown);
    } else if (entry.name.endsWith('.md')) {
      fs.writeFileSync(dest, transformMarkdown(fs.readFileSync(source, 'utf8')));
    } else {
      fs.copyFileSync(source, dest);
    }
  }
}

// Recursively find all SKILL.md files (supports nested skills like axiom-ios-ml/coreml/)
interface SkillEntry {
  name: string;       // from frontmatter or directory name
  sourcePath: string; // full path to SKILL.md
  content: string;    // file content
  frontmatter: Record<string, string>;
}

function findSkillEntries(dir: string): SkillEntry[] {
  const results: SkillEntry[] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const entryPath = path.join(dir, entry.name);
    const skillFile = path.join(entryPath, 'SKILL.md');
    if (fs.existsSync(skillFile)) {
      const content = fs.readFileSync(skillFile, 'utf8');
      const fm = parseFrontmatter(content);
      const name = fm.name || entry.name;
      if (!EXCLUDE_SKILLS.has(name)) {
        results.push({ name, sourcePath: skillFile, content, frontmatter: fm });
      }
    }
    // Recurse into subdirectories
    results.push(...findSkillEntries(entryPath));
  }
  return results;
}

// Copy skills and generate openai.yaml
const skillEntries = findSkillEntries(SOURCE_SKILLS);

// Map Claude's nested skill names to their Codex router. Codex discovers only
// the top-level generated skills, so `/skill axiom:<child>` references must be
// rewritten to the owning router + child reference file.
const childToRouter = new Map<string, string>();
for (const skill of skillEntries) {
  const refsDir = path.join(path.dirname(skill.sourcePath), 'skills');
  if (!fs.existsSync(refsDir)) continue;
  for (const entry of fs.readdirSync(refsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const child = entry.name.replace(/\.md$/, '');
    const previous = childToRouter.get(child);
    if (previous && previous !== skill.name) {
      throw new Error(`Codex child skill collision: ${child} belongs to ${previous} and ${skill.name}`);
    }
    childToRouter.set(child, skill.name);
  }
}

let copied = 0;
for (const skill of skillEntries) {
  const destDir = path.join(OUTPUT_SKILLS, skill.name);
  fs.mkdirSync(destDir, { recursive: true });
  const parsed = matter(skill.content);
  const sanitized = sanitizeCodexFrontmatter(parsed.data, skill.name);
  const rewrittenBody = rewriteCodexContent(parsed.content, {
    currentRouter: skill.name,
    childToRouter,
  });
  writeSkillMarkdown(destDir, rewrittenBody, sanitized);

  // Copy skills/ directory if it exists (skill suites)
  const refsDir = path.join(path.dirname(skill.sourcePath), 'skills');
  if (fs.existsSync(refsDir)) {
    const destRefs = path.join(destDir, 'skills');
    copySupportTree(refsDir, destRefs, (content) => rewriteCodexContent(content, {
      currentRouter: skill.name,
      childToRouter,
    }));
  }

  // Generate agents/openai.yaml from frontmatter
  if (skill.frontmatter.name && skill.frontmatter.description) {
    writeOpenAiYaml(destDir, skill.name, skill.frontmatter.description, true);
  } else {
    console.warn(`  warn: skipped openai.yaml for ${skill.name} (missing name or description in frontmatter)`);
  }

  copied++;
}

// Generate plugin.json
const pluginManifest = {
  name: 'axiom',
  version,
  description: 'Battle-tested skills for modern iOS development — SwiftUI, concurrency, data, performance, networking, accessibility, and more.',
  author: {
    name: 'Charles Wiltgen',
    url: 'https://charleswiltgen.github.io/Axiom/',
  },
  homepage: 'https://charleswiltgen.github.io/Axiom/',
  repository: 'https://github.com/CharlesWiltgen/Axiom',
  license: 'MIT',
  keywords: ['ios', 'swift', 'swiftui', 'xcode', 'apple', 'mobile', 'development'],
  skills: './skills/',
  // Relative path from the plugin root (axiom-codex/) to the MCP
  // server list. Codex's plugin loader resolves this path against the
  // plugin root and reads PluginMcpFile from it. The file itself is
  // written alongside plugin.json below. Schema source:
  //   https://github.com/openai/codex/blob/main/codex-rs/core-plugins/src/loader.rs
  mcpServers: './.mcp.json',
  interface: {
    displayName: 'Axiom',
    shortDescription: 'Battle-tested iOS development skills',
    longDescription: 'Axiom gives AI coding assistants deep iOS development expertise — preventing data loss from bad migrations, catching memory leaks, diagnosing build failures, and guiding Swift concurrency, SwiftUI, networking, accessibility, and more.',
    developerName: 'Charles Wiltgen',
    category: 'Development',
    capabilities: ['Read', 'Write'],
    websiteURL: 'https://charleswiltgen.github.io/Axiom/',
    privacyPolicyURL: 'https://charleswiltgen.github.io/Axiom/privacy',
    termsOfServiceURL: 'https://charleswiltgen.github.io/Axiom/terms',
    brandColor: '#3451b2',
    defaultPrompt: [
      'Check my SwiftUI code for performance issues',
      'Help me fix this build failure',
      'How do I safely add a database column?',
    ],
  },
};

fs.writeFileSync(
  path.join(OUTPUT_MANIFEST, 'plugin.json'),
  JSON.stringify(pluginManifest, null, 2) + '\n'
);

// Generate .mcp.json — the plugin-local MCP server list Codex reads when
// a user installs the plugin. Keyed by logical server name; each value
// maps onto Codex's McpServerConfig (same shape as ~/.codex/config.toml's
// [mcp_servers.NAME] section). Lives at the plugin root so the
// pluginManifest.mcpServers path ('./.mcp.json') resolves correctly.
const mcpFile = {
  mcpServers: {
    axiom: {
      command: 'npx',
      args: ['-y', 'axiom-mcp'],
    },
  },
};
fs.writeFileSync(
  path.join(OUTPUT_DIR, '.mcp.json'),
  JSON.stringify(mcpFile, null, 2) + '\n'
);

// Codex's plugin loader does not add a Claude-style `bin/` directory to PATH,
// but Axiom's SessionStart hook publishes the absolute installed paths. Ship the
// same binaries so CLI-backed workflows (including xcui, which has no MCP wrapper)
// remain available in the native Codex plugin.
const SOURCE_BIN = path.join(root, '.claude-plugin/plugins/axiom/bin');
const OUTPUT_BIN = path.join(OUTPUT_DIR, 'bin');
let binariesCopied = 0;
if (fs.existsSync(SOURCE_BIN)) {
  fs.mkdirSync(OUTPUT_BIN, { recursive: true });
  for (const file of fs.readdirSync(SOURCE_BIN)) {
    const source = path.join(SOURCE_BIN, file);
    if (!fs.statSync(source).isFile()) continue;
    const dest = path.join(OUTPUT_BIN, file);
    fs.copyFileSync(source, dest);
    fs.chmodSync(dest, 0o755);
    binariesCopied++;
  }
}

// --- Generate hooks/ — port the Claude Code lifecycle hooks to Codex (bd axiom-25ll) ---
// Codex plugins auto-discover hooks at the plugin-root hooks/hooks.json. translateHooksToCodex
// rewrites ${CLAUDE_PLUGIN_ROOT} -> ${PLUGIN_ROOT}, drops groups Codex can't fire ("Read"),
// and strips matchers Codex rejects (UserPromptSubmit/Stop). The script copy is a DENYLIST
// (shouldCopyHookScript) so transitive deps (session-start.sh -> session-start.py ->
// project_detect.py, none of which appear in hooks.json) are copied automatically.
const SOURCE_HOOKS = path.join(root, '.claude-plugin/plugins/axiom/hooks');
const OUTPUT_HOOKS = path.join(OUTPUT_DIR, 'hooks');
fs.mkdirSync(OUTPUT_HOOKS, { recursive: true });

const ccHooks = JSON.parse(fs.readFileSync(path.join(SOURCE_HOOKS, 'hooks.json'), 'utf8'));
fs.writeFileSync(
  path.join(OUTPUT_HOOKS, 'hooks.json'),
  JSON.stringify(translateHooksToCodex(ccHooks), null, 2) + '\n'
);

let hookScriptsCopied = 0;
for (const file of fs.readdirSync(SOURCE_HOOKS)) {
  if (!shouldCopyHookScript(file)) continue;
  const dest = path.join(OUTPUT_HOOKS, file);
  const source = path.join(SOURCE_HOOKS, file);
  const sourceContent = fs.readFileSync(source, 'utf8');
  fs.writeFileSync(dest, rewriteHookScriptForCodex(sourceContent));
  fs.chmodSync(dest, fs.statSync(source).mode & 0o777);
  hookScriptsCopied++;
}

// --- Convert agents to on-demand Codex skills ---
const SOURCE_AGENTS = path.join(root, '.claude-plugin/plugins/axiom/agents');

// Agents that require Bash/Edit/Write tools — these need interactive capabilities
// and should note that in their description
const AGENTS_NEEDING_BASH = new Set([
  'build-fixer', 'build-optimizer', 'crash-analyzer', 'performance-profiler',
  'screenshot-validator', 'simulator-tester', 'test-debugger', 'test-runner',
]);

// Map agent names to Codex skill names (axiom- prefix + verb-first naming)
const AGENT_NAME_MAP: Record<string, string> = {
  'build-fixer': 'axiom-fix-build',
  'build-optimizer': 'axiom-optimize-build',
  'crash-analyzer': 'axiom-analyze-crash',
  'health-check': 'axiom-health-check',
  'iap-implementation': 'axiom-implement-iap',
  'modernization-helper': 'axiom-modernize',
  'performance-profiler': 'axiom-profile-performance',
  'screenshot-validator': 'axiom-validate-screenshots',
  'simulator-tester': 'axiom-test-simulator',
  'spm-conflict-resolver': 'axiom-resolve-spm',
  'test-debugger': 'axiom-debug-tests',
  'test-failure-analyzer': 'axiom-analyze-test-failures',
  'test-runner': 'axiom-run-tests',
};

// Default: *-auditor → axiom-audit-*, *-analyzer → axiom-analyze-*, *-scanner → axiom-scan-*
function agentToSkillName(agentName: string): string {
  if (AGENT_NAME_MAP[agentName]) return AGENT_NAME_MAP[agentName];
  if (agentName.endsWith('-auditor')) return `axiom-audit-${agentName.replace(/-auditor$/, '')}`;
  if (agentName.endsWith('-analyzer')) return `axiom-analyze-${agentName.replace(/-analyzer$/, '')}`;
  if (agentName.endsWith('-scanner')) return `axiom-scan-${agentName.replace(/-scanner$/, '')}`;
  return `axiom-${agentName}`;
}

const agentToSkill = new Map(
  fs.readdirSync(SOURCE_AGENTS)
    .filter((file) => file.endsWith('.md'))
    .map((file) => {
      const agentName = file.replace(/\.md$/, '');
      return [agentName, agentToSkillName(agentName)] as const;
    }),
);

const agentFiles = fs.readdirSync(SOURCE_AGENTS)
  .filter(f => f.endsWith('.md'));

let agentsCopied = 0;
for (const file of agentFiles) {
  const agentName = file.replace(/\.md$/, '');
  const skillName = agentToSkillName(agentName);
  const content = fs.readFileSync(path.join(SOURCE_AGENTS, file), 'utf8');
  const { data: fm, content: body } = matter(content);

  if (!isEmittableAgent(fm)) {
    console.warn(`  warn: skipped agent ${agentName} (missing name or description)`);
    continue;
  }

  const description = agentDescriptionToSkillDescription(
    typeof fm.description === 'string' ? fm.description : ''
  );

  const needsBash = AGENTS_NEEDING_BASH.has(agentName);
  const bashNote = needsBash
    ? '\n\n> **Note:** This audit may use Bash commands to run builds, tests, or CLI tools.\n'
    : '';

  const references = referencedAgentSkills(body, agentToSkill)
    .filter(({ skillName: target }) => target !== skillName);
  const dispatch = references.length > 0
    ? [
        '## Converted agent dispatch',
        '',
        'Axiom custom agents are sibling Codex skills. When this workflow delegates to one, read and follow the linked skill. Use Codex subagents when the work is genuinely parallel.',
        '',
        ...references.map(({ agentName: referencedAgent, skillName: target }) =>
          `- \`${referencedAgent}\` → [\`$${target}\`](../${target}/SKILL.md)`),
        '',
      ].join('\n')
    : '';
  const destDir = path.join(OUTPUT_SKILLS, skillName);
  fs.mkdirSync(destDir, { recursive: true });
  const rewrittenBody = rewriteCodexContent(`${dispatch}${bashNote}${body.trim()}`, { childToRouter });
  writeSkillMarkdown(destDir, rewrittenBody, {
    name: skillName,
    description,
    license: 'MIT',
  });

  // Claude's disable-model-invocation semantics map to Codex's invocation
  // policy in agents/openai.yaml, not SKILL.md frontmatter.
  writeOpenAiYaml(destDir, skillName, description, false);

  agentsCopied++;
}

// --- Convert Claude slash commands to explicit Codex skills ---
// Codex plugins do not have a separate `commands/` component. A collision-free
// `axiom-command-*` namespace preserves every command workflow without replacing
// the converted specialist-agent skills above.
const SOURCE_COMMANDS = path.join(root, '.claude-plugin/plugins/axiom/commands');
const commandFiles = fs.readdirSync(SOURCE_COMMANDS)
  .filter((file) => file.endsWith('.md'))
  .sort();

let commandsCopied = 0;
for (const file of commandFiles) {
  const commandName = file.replace(/\.md$/, '');
  const skillName = commandToSkillName(commandName);
  const source = fs.readFileSync(path.join(SOURCE_COMMANDS, file), 'utf8');
  const parsed = matter(source);
  const description = typeof parsed.data.description === 'string'
    ? parsed.data.description
        .replace(/\(launches ([^)]+) agent\)/gi, '(uses the $1 specialist workflow)')
        .replace(/ using the ([a-z0-9-]+) agent$/i, ' using the $1 specialist workflow')
    : `Run Axiom's ${commandName} workflow.`;
  const references = referencedAgentSkills(parsed.content, agentToSkill);
  const dispatch = references.length > 0
    ? [
        '',
        '## Converted agent dispatch',
        '',
        'Axiom custom agents are sibling Codex skills. When the workflow says to launch one, read and follow the linked skill in the current session. Use Codex subagents only when parallelism materially helps.',
        '',
        ...references.map(({ agentName, skillName: target }) =>
          `- \`${agentName}\` → [\`$${target}\`](../${target}/SKILL.md)`),
        '',
      ].join('\n')
    : '';
  const invocation = [
    '## Codex invocation',
    '',
    `This preserves Axiom's \`${commandName}\` command workflow for Codex. Invoke it as \`$${skillName}\`. Treat any text after the skill mention as this workflow's command arguments.`,
    dispatch,
    '',
  ].join('\n');
  const rewrittenBody = rewriteCodexContent(parsed.content, {
    childToRouter,
    commandArguments: true,
  });
  const destDir = path.join(OUTPUT_SKILLS, skillName);
  fs.mkdirSync(destDir, { recursive: true });
  writeSkillMarkdown(destDir, `${invocation}\n${rewrittenBody}`, {
    name: skillName,
    description,
    license: 'MIT',
  });
  writeOpenAiYaml(destDir, skillName, description, false);
  commandsCopied++;
}

// Summary
const skipped = EXCLUDE_SKILLS.size;
console.log(`axiom-codex built: ${copied} router skills (${skipped} excluded) + ${agentsCopied} agent-skills + ${commandsCopied} command-skills + ${hookScriptsCopied} hook scripts + ${binariesCopied} binaries, v${version}`);
