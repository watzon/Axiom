// Provider-specific rewrites used by the generated OMP / Pi plugin.
// Keep this module dependency-free so unit tests can exercise the migration
// contract without building the full package.

/** @type {Readonly<Record<string, string>>} */
export const CLAUDE_TO_OMP_TOOLS = Object.freeze({
  Bash: 'bash',
  Read: 'read',
  Grep: 'grep',
  Glob: 'glob',
  Edit: 'edit',
  Write: 'write',
  Task: 'task',
  Agent: 'task',
  WebFetch: 'web_search',
  WebSearch: 'web_search',
});

/** Claude-only agent frontmatter keys that must not appear in OMP agents. */
export const CLAUDE_ONLY_AGENT_KEYS = Object.freeze([
  'model',
  'color',
  'hooks',
  'skills',
  'mcp',
  'background',
  'exempt-from-routing',
  'exempt_from_routing',
  'allowed-tools',
  'allowed_tools',
]);

/** Claude-only command frontmatter keys dropped for OMP. */
export const CLAUDE_ONLY_COMMAND_KEYS = Object.freeze([
  'disable-model-invocation',
  'disable_model_invocation',
  'allowed-tools',
  'allowed_tools',
  'user-invocable',
  'user_invocable',
  'hooks',
  'model',
  'color',
  'effort',
  'context',
  // Named Claude argument schemas are ignored by OMP's file-command loader
  // (args is a positional string[]). Drop so generated frontmatter matches runtime.
  'arguments',
  'argument',
  'argument-hint',
  'argument_hint',
]);

/** Source counts the generator asserts against. */
export const EXPECTED_OMP_COUNTS = Object.freeze({
  skills: 27,
  agents: 41,
  commands: 15,
});

/**
 * Current OMP package the generated extension must typecheck against.
 * Keep in sync with the linked OMP release used for discovery contracts.
 */
export const OMP_CODING_AGENT_PACKAGE = '@oh-my-pi/pi-coding-agent';
export const OMP_CODING_AGENT_VERSION = '16.4.5';

/**
 * Map a Claude tool identifier to the OMP lowercase tool name.
 * Unknown tools are lowercased as a conservative fallback.
 * @param {string} tool
 * @returns {string}
 */
export function mapClaudeTool(tool) {
  if (typeof tool !== 'string' || tool.length === 0) return tool;
  if (Object.prototype.hasOwnProperty.call(CLAUDE_TO_OMP_TOOLS, tool)) {
    return CLAUDE_TO_OMP_TOOLS[tool];
  }
  // Already-lowercase OMP tools pass through; PascalCase unknowns → lowercase.
  return tool.toLowerCase();
}

/**
 * Map and de-duplicate a Claude tools list into OMP tools, preserving order.
 * @param {unknown} tools
 * @returns {string[] | undefined}
 */
export function mapClaudeTools(tools) {
  if (!Array.isArray(tools)) return undefined;
  const seen = new Set();
  const mapped = [];
  for (const tool of tools) {
    if (typeof tool !== 'string') continue;
    const name = mapClaudeTool(tool);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    mapped.push(name);
  }
  return mapped;
}

/**
 * True when the Claude tools list can launch subagents (Agent/Task).
 * @param {unknown} tools
 * @returns {boolean}
 */
export function sourceDeclaresSpawnTools(tools) {
  if (!Array.isArray(tools)) return false;
  return tools.some((t) => t === 'Agent' || t === 'Task');
}

/**
 * Resolve OMP `spawns` for an agent that declares Agent/Task.
 * Prefers an explicit allowlist (e.g. health-check auditors) when provided;
 * otherwise unrestricted `*`.
 * @param {string} agentName
 * @param {unknown} tools
 * @param {{ spawnableAgents?: string[] }} [options]
 * @returns {string[] | '*' | undefined}
 */
export function resolveAgentSpawns(agentName, tools, options = {}) {
  if (!sourceDeclaresSpawnTools(tools)) return undefined;
  const allow = Array.isArray(options.spawnableAgents)
    ? options.spawnableAgents.filter((n) => typeof n === 'string' && n && n !== agentName)
    : [];
  if (allow.length > 0) return allow;
  return '*';
}

/**
 * Build OMP before_agent_start systemPrompt parts: preserve existing ordered
 * parts, then append session context and prompt-routing context as distinct
 * entries when present.
 * @param {string[] | string | null | undefined} systemPrompt
 * @param {string | null | undefined} sessionContext
 * @param {string | null | undefined} routeContext
 * @returns {string[]}
 */
export function buildOmpSystemPromptParts(systemPrompt, sessionContext, routeContext) {
  /** @type {string[]} */
  const parts = Array.isArray(systemPrompt)
    ? systemPrompt.filter((p) => typeof p === 'string')
    : (typeof systemPrompt === 'string' && systemPrompt ? [systemPrompt] : []);
  if (sessionContext) parts.push(sessionContext);
  if (routeContext) parts.push(routeContext);
  return parts;
}

/**
 * Skill inventory used to resolve Claude skill invocations to real OMP URIs.
 * @typedef {{ topLevel: Set<string>, childToRouter: Map<string, string> }} SkillInventory
 */

/**
 * Build a skill inventory from top-level skill directory names and nested
 * child basenames under each suite's `skills/` folder.
 * @param {Iterable<string>} topLevelNames
 * @param {Iterable<[string, string]>} [childRouterEntries] child basename → router
 * @returns {SkillInventory}
 */
export function createSkillInventory(topLevelNames, childRouterEntries = []) {
  const topLevel = new Set(
    [...topLevelNames].filter((n) => typeof n === 'string' && n.length > 0),
  );
  /** @type {Map<string, string>} */
  const childToRouter = new Map();
  for (const entry of childRouterEntries) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const [child, router] = entry;
    if (typeof child !== 'string' || typeof router !== 'string') continue;
    if (!child || !router) continue;
    childToRouter.set(child, router);
  }
  return { topLevel, childToRouter };
}

/**
 * Resolve a Claude skill target to an OMP skill:// URI path (no scheme).
 * - `axiom-build` → `axiom-build` (top-level root)
 * - `axiom:build-performance` → `axiom-build/skills/build-performance.md`
 * - bare child with known owner → same nested path
 * Returns null when the target cannot be resolved to a known root.
 * @param {string} raw
 * @param {SkillInventory | null | undefined} inventory
 * @returns {string | null}
 */
export function resolveSkillUriPath(raw, inventory) {
  if (typeof raw !== 'string' || !raw) return null;
  const target = raw.trim();
  if (!target) return null;

  // Plugin-namespaced child: axiom:build-performance
  const nested = target.match(/^axiom:([a-z0-9-]+)$/);
  if (nested) {
    const child = nested[1];
    const router = inventory?.childToRouter.get(child);
    if (router) return `${router}/skills/${child}.md`;
    // Unknown child — do not invent a nonexistent top-level root.
    return null;
  }

  // Top-level suite / standalone skill.
  if (inventory?.topLevel.has(target)) return target;

  // Bare child basename (no axiom: prefix) with a known owner.
  const router = inventory?.childToRouter.get(target);
  if (router) return `${router}/skills/${target}.md`;

  // Without inventory, only accept already-top-level axiom-* names.
  if (!inventory && /^axiom-[a-z0-9-]+$/.test(target)) return target;

  return null;
}

/**
 * Format a resolved skill path as a read instruction.
 * @param {string} uriPath
 * @returns {string}
 */
export function formatSkillRead(uriPath) {
  return `read skill://${uriPath}`;
}

/**
 * Translate Claude named-arg Handlebars (`args.scheme` / `args.target`) into
 * OMP positional placeholders (`$1`, `$2`, `$ARGUMENTS`).
 * @param {string} content
 * @returns {string}
 */
export function rewriteNamedArgsToPositional(content) {
  let output = content;

  // Nested {{#if args.target}} inside a scheme branch becomes an optional $2 note.
  // Outer scheme if/else → explicit $1 empty/non-empty branches.
  output = output.replace(
    /\{\{#if\s+args\.scheme\}\}([\s\S]*?)\{\{else\}\}([\s\S]*?)\{\{\/if\}\}/g,
    (_match, ifBody, elseBody) => {
      const thenPart = String(ifBody)
        .replace(
          /\{\{#if\s+args\.target\}\}([\s\S]*?)\{\{\/if\}\}/g,
          (_m, body) => {
            const inner = String(body)
              .replace(/\{\{args\.target\}\}/g, '$2')
              .replace(/\{\{args\.scheme\}\}/g, '$1')
              .trim();
            return inner ? ` (optional $2: ${inner})` : '';
          },
        )
        .replace(/\{\{args\.scheme\}\}/g, '$1')
        .replace(/\{\{args\.target\}\}/g, '$2')
        .replace(/\s+$/, '');
      const elsePart = String(elseBody)
        .replace(/\{\{args\.scheme\}\}/g, '$1')
        .replace(/\{\{args\.target\}\}/g, '$2')
        .replace(/\s+$/, '');
      return (
        `If $1 is provided:\n${thenPart}\n\n`
        + `If $1 is empty (no scheme in $ARGUMENTS):\n${elsePart}`
      );
    },
  );

  // Standalone conditionals / interpolations that remain.
  output = output
    .replace(/\{\{#if\s+args\.target\}\}([\s\S]*?)\{\{\/if\}\}/g, (_m, body) => {
      const inner = String(body)
        .replace(/\{\{args\.target\}\}/g, '$2')
        .replace(/\{\{args\.scheme\}\}/g, '$1')
        .trim();
      return inner ? `If $2 is provided: ${inner}` : '';
    })
    .replace(/\{\{#if\s+args\.scheme\}\}([\s\S]*?)\{\{\/if\}\}/g, (_m, body) =>
      String(body)
        .replace(/\{\{args\.scheme\}\}/g, '$1')
        .replace(/\{\{args\.target\}\}/g, '$2'))
    .replace(/\{\{args\.scheme\}\}/g, '$1')
    .replace(/\{\{args\.target\}\}/g, '$2')
    .replace(/\{\{else\}\}/g, '')
    .replace(/\{\{\/if\}\}/g, '');

  return output;
}

/**
 * Expand OMP positional placeholders the same way the runtime does
 * (`$1`, `$2`, …, `$@` / `$ARGUMENTS`). Used by tests to prove arg propagation.
 * @param {string} content
 * @param {string[]} args
 * @returns {string}
 */
export function expandOmpCommandArgs(content, args) {
  const list = Array.isArray(args) ? args.map((a) => String(a)) : [];
  const all = list.join(' ');
  return content.replace(/\$(\d+|@|ARGUMENTS)/g, (match, token) => {
    if (token === '@' || token === 'ARGUMENTS') return all;
    const index = Number(token) - 1;
    if (!Number.isInteger(index) || index < 0) return match;
    return list[index] ?? '';
  });
}

/**
 * Collect every skill:// URI path (host + optional path) from content.
 * @param {string} content
 * @returns {string[]}
 */
export function collectSkillUriPaths(content) {
  /** @type {string[]} */
  const found = [];
  const re = /skill:\/\/([a-z0-9-]+(?:\/[^\s)`'"<>]*)?)/gi;
  let m;
  while ((m = re.exec(content)) !== null) {
    // Strip trailing markdown punctuation.
    const path = m[1].replace(/[.,;:]+$/, '');
    found.push(path);
  }
  return found;
}

/**
 * True when every skill:// root in content exists in the inventory.
 * Nested paths must also match a known child under that root.
 * @param {string} content
 * @param {SkillInventory} inventory
 * @returns {{ ok: boolean, unresolved: string[] }}
 */
export function validateSkillUris(content, inventory) {
  const unresolved = [];
  for (const uriPath of collectSkillUriPaths(content)) {
    const slash = uriPath.indexOf('/');
    const root = slash === -1 ? uriPath : uriPath.slice(0, slash);
    const rest = slash === -1 ? '' : uriPath.slice(slash + 1);
    if (!inventory.topLevel.has(root)) {
      unresolved.push(uriPath);
      continue;
    }
    if (!rest) continue;
    // Expected nested form: skills/<child>.md
    const childMatch = rest.match(/^skills\/([a-z0-9-]+)\.md$/);
    if (!childMatch) {
      unresolved.push(uriPath);
      continue;
    }
    const owner = inventory.childToRouter.get(childMatch[1]);
    if (owner !== root) unresolved.push(uriPath);
  }
  return { ok: unresolved.length === 0, unresolved };
}

/**
 * Recursively rewrite string leaves in frontmatter with rewriteOmpContent.
 * Keeps non-string values (tools arrays, booleans) intact.
 * @param {unknown} value
 * @param {{ inventory?: SkillInventory | null, commandArguments?: boolean }} [options]
 * @returns {unknown}
 */
export function rewriteOmpFrontmatterValue(value, options = {}) {
  if (typeof value === 'string') return rewriteOmpContent(value, options);
  if (Array.isArray(value)) {
    return value.map((item) => rewriteOmpFrontmatterValue(item, options));
  }
  if (value && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      out[key] = rewriteOmpFrontmatterValue(child, options);
    }
    return out;
  }
  return value;
}

/**
 * Transform Claude agent frontmatter into OMP task-agent frontmatter.
 * Preserves name/description; maps tools; skills → autoloadSkills;
 * emits spawns when Agent/Task are declared; drops model/color/hooks/Claude-only keys.
 * Provider-rewrites string fields (description examples often hold `/axiom:`).
 * @param {Record<string, unknown> | null | undefined} frontmatter
 * @param {string} fallbackName
 * @param {{ spawnableAgents?: string[], inventory?: SkillInventory | null }} [options]
 * @returns {Record<string, unknown>}
 */
export function transformAgentFrontmatter(frontmatter, fallbackName, options = {}) {
  const input = frontmatter ?? {};
  const drop = new Set(CLAUDE_ONLY_AGENT_KEYS);
  /** @type {Record<string, unknown>} */
  const out = {};

  for (const [key, value] of Object.entries(input)) {
    if (drop.has(key)) continue;
    // skills is handled explicitly below as autoloadSkills
    if (key === 'tools') continue;
    if (key === 'spawns') continue;
    out[key] = rewriteOmpFrontmatterValue(value, {
      inventory: options.inventory ?? null,
    });
  }

  out.name = typeof out.name === 'string' && out.name
    ? out.name
    : fallbackName;
  if (typeof out.description !== 'string' || !out.description) {
    out.description = `Run the ${out.name} agent.`;
  }

  const tools = mapClaudeTools(input.tools);
  if (tools && tools.length > 0) out.tools = tools;

  const skills = Array.isArray(input.skills)
    ? input.skills.filter((s) => typeof s === 'string')
    : [];
  if (skills.length > 0) out.autoloadSkills = skills;

  const spawns = resolveAgentSpawns(String(out.name), input.tools, options);
  if (spawns !== undefined) out.spawns = spawns;

  return out;
}

/**
 * Light command frontmatter sanitize — keep workflows' description,
 * drop Claude-only invocation metadata and named-argument schemas.
 * Provider-rewrites string fields so help text uses `/axiom-*`.
 * @param {Record<string, unknown> | null | undefined} frontmatter
 * @param {string} fallbackName
 * @param {{ inventory?: SkillInventory | null }} [options]
 * @returns {Record<string, unknown>}
 */
export function transformCommandFrontmatter(frontmatter, fallbackName, options = {}) {
  const input = frontmatter ?? {};
  const drop = new Set(CLAUDE_ONLY_COMMAND_KEYS);
  /** @type {Record<string, unknown>} */
  const out = {};

  for (const [key, value] of Object.entries(input)) {
    if (drop.has(key)) continue;
    out[key] = rewriteOmpFrontmatterValue(value, {
      inventory: options.inventory ?? null,
    });
  }

  if (typeof out.name !== 'string' || !out.name) {
    // Only inject name when the source already used one, or when we need a label.
    // Prefer preserving description-only command frontmatter when that was the style.
    if (Object.prototype.hasOwnProperty.call(input, 'name')) {
      out.name = fallbackName;
    }
  }
  if (typeof out.description !== 'string' || !out.description) {
    out.description = `Run the ${fallbackName} workflow.`;
  }

  return out;
}

/**
 * Rewrite Claude Task / Skill / Agent wording to OMP task + skill:// semantics
 * without corrupting unrelated prose (e.g. Swift `Task` concurrency).
 * @param {string} content
 * @param {{
 *   inventory?: SkillInventory | null,
 *   commandArguments?: boolean,
 * }} [options]
 * @returns {string}
 */
export function rewriteOmpContent(content, options = {}) {
  const inventory = options.inventory ?? null;
  let output = content;

  // Explicit <Task> launch templates → OMP task guidance, preserving the prompt.
  output = output.replace(
    /<Task>\s*subagent_type:\s*axiom:([a-z0-9-]+)\s*\n\s*prompt:\s*\|\s*\n([\s\S]*?)<\/Task>/gi,
    (_match, agentName, prompt) => {
      const body = prompt.replace(/\s+$/, '');
      return `Launch the \`${agentName}\` agent with the task tool:\n\n${body}`;
    },
  );
  // Any remaining <Task>...</Task> blocks: unwrap inner text without Claude tags.
  output = output.replace(/<Task>\s*([\s\S]*?)<\/Task>/gi, (_match, inner) => {
    const cleaned = String(inner)
      .replace(/^\s*subagent_type:\s*axiom:([a-z0-9-]+)\s*$/gim, 'Agent: `$1`')
      .replace(/^\s*subagent_type:\s*([a-z0-9:-]+)\s*$/gim, 'Agent: `$1`')
      .replace(/^\s*prompt:\s*\|\s*$/gim, '')
      .trim();
    return cleaned
      ? `Launch with the task tool:\n\n${cleaned}`
      : 'Launch with the task tool.';
  });

  // Named Claude command-template args → OMP positional / $ARGUMENTS.
  if (options.commandArguments
    || /\{\{\s*#?if\s+args\./.test(output)
    || /\{\{\s*args\./.test(output)) {
    output = rewriteNamedArgsToPositional(output);
  }

  // Claude slash commands → installed OMP `/axiom-*` aliases (extension + docs).
  // Leave bare file-command names alone; only rewrite the Claude `:` form.
  output = output.replace(/\/axiom:([a-z0-9-]+)/g, '/axiom-$1');

  // Claude skill invocation syntax → inventory-resolved skill:// reads.
  // Nested first so `axiom:child` is not partially eaten by other patterns.
  output = output.replace(
    /\/skill\s+axiom:([a-z0-9-]+)/g,
    (_match, child) => {
      const uriPath = resolveSkillUriPath(`axiom:${child}`, inventory);
      if (!uriPath) {
        // Prefer owning-router resolution; fall back to a clear nested hint only
        // when inventory is absent (unit tests without suite map).
        return inventory
          ? `read skill://(unresolved-child:${child})`
          : `read skill://axiom-${child}`;
      }
      return formatSkillRead(uriPath);
    },
  );
  output = output.replace(
    /\/skill\s+(axiom-[a-z0-9-]+)/g,
    (_match, name) => {
      const uriPath = resolveSkillUriPath(name, inventory);
      return formatSkillRead(uriPath ?? name);
    },
  );
  // OMP slash form already uses a colon: normalize any remaining `/skill name`.
  output = output.replace(
    /(?<!\w)\/skill:([a-z0-9-]+)/g,
    (_match, name) => {
      const uriPath = resolveSkillUriPath(name, inventory)
        ?? resolveSkillUriPath(`axiom:${name}`, inventory);
      if (uriPath) return `/skill:${uriPath.split('/')[0]}`;
      return `/skill:${name}`;
    },
  );

  // Explicit Claude tool wording → OMP semantics (phrase-scoped, not bare tokens).
  output = output
    .replace(
      /Launch that agent using the Task tool with subagent_type set to the agent name/g,
      'Launch that agent using the task tool',
    )
    .replace(
      /Use the Task tool with `run_in_background: true` parameter/g,
      'Use the task tool with non-blocking parallel execution',
    )
    .replace(
      /Use the Agent tool with `run_in_background: true`/g,
      'Use the task tool with non-blocking parallel execution',
    )
    .replace(
      /Use TaskOutput tool to retrieve each agent's summary/g,
      'Collect each task result summary',
    )
    .replace(
      /Use TaskOutput to collect the summary from each background agent/g,
      'Collect the summary from each background task',
    )
    .replace(
      /Use TaskOutput to collect/g,
      'Collect task results for',
    )
    .replace(/TaskOutput tool/g, 'task result collection')
    .replace(/TaskOutput/g, 'task result collection')
    .replace(/Invoke matching skill\*\* using the Skill tool/g,
      'Invoke matching skill** via `read skill://...`')
    .replace(/using the Skill tool/g, 'via `read skill://...`')
    .replace(/Skill tool/g, '`read skill://...`')
    .replace(/Task tool/g, 'task tool')
    .replace(/Agent tool/g, 'task tool')
    .replace(/Agent calls/g, 'task launches')
    .replace(/`run_in_background:\s*true`/g, 'non-blocking parallel execution')
    .replace(/subagent_type set to the agent name/g, 'the agent name')
    .replace(/`subagent_type`/g, 'the agent name');

  return output;
}
/**
 * Full agent markdown transform: frontmatter + body.
 * @param {string} raw
 * @param {string} fallbackName
 * @param {{ parse: (s: string) => { data: Record<string, unknown>, content: string }, stringify: (content: string, data: Record<string, unknown>) => string }} matter
 * @param {{ spawnableAgents?: string[], inventory?: SkillInventory | null }} [options]
 * @returns {string}
 */
export function transformAgentDocument(raw, fallbackName, matter, options = {}) {
  const { data, content } = matter.parse(raw);
  const frontmatter = transformAgentFrontmatter(data, fallbackName, options);
  const body = rewriteOmpContent(content, { inventory: options.inventory ?? null });
  return matter.stringify(body.replace(/^\uFEFF?/, '').replace(/^\n+/, ''), frontmatter);
}

/**
 * Full command markdown transform: light frontmatter sanitize + body rewrite.
 * Translates named args to positional/$ARGUMENTS and rewrites skill/command refs.
 * @param {string} raw
 * @param {string} fallbackName
 * @param {{ parse: (s: string) => { data: Record<string, unknown>, content: string }, stringify: (content: string, data: Record<string, unknown>) => string }} matter
 * @param {{ inventory?: SkillInventory | null }} [options]
 * @returns {string}
 */
export function transformCommandDocument(raw, fallbackName, matter, options = {}) {
  const { data, content } = matter.parse(raw);
  const frontmatter = transformCommandFrontmatter(data, fallbackName, options);
  const body = rewriteOmpContent(content, {
    inventory: options.inventory ?? null,
    commandArguments: true,
  });
  return matter.stringify(body.replace(/^\uFEFF?/, '').replace(/^\n+/, ''), frontmatter);
}
