// Provider-specific rewrites used by the generated Codex plugin.
// Keep this module dependency-free so unit tests can exercise the migration
// contract without building the full plugin.

const CLAUDE_ONLY_FRONTMATTER = new Set([
  'allowed-tools',
  'allowed_tools',
  'argument',
  'argument-hint',
  'argument_hint',
  'arguments',
  'context',
  'disable-model-invocation',
  'disable_model_invocation',
  'effort',
  'hooks',
  'model',
  'user-invocable',
  'user_invocable',
]);

export function sanitizeCodexFrontmatter(frontmatter, fallbackName) {
  const sanitized = {};
  for (const [key, value] of Object.entries(frontmatter ?? {})) {
    if (!CLAUDE_ONLY_FRONTMATTER.has(key)) sanitized[key] = value;
  }
  sanitized.name = sanitized.name || fallbackName;
  sanitized.description = sanitized.description || `Run the ${fallbackName} workflow.`;
  sanitized.license = sanitized.license || 'MIT';
  return sanitized;
}

export function commandToSkillName(commandName) {
  return `axiom-command-${commandName}`;
}

export function agentDescriptionToSkillDescription(description) {
  const clean = description
    .replace(/<example>[\s\S]*?<\/example>/g, '')
    .replace(/Explicit command:.*$/gm, '')
    .trim();
  // A sentence-ending period must be followed by whitespace or EOF. This avoids
  // truncating descriptions at file extensions such as `.ips` and `.crash`.
  const firstSentence = clean.match(/^.*?\.(?=\s|$)/s)?.[0] || clean.split('\n')[0];
  let result = firstSentence.trim().replace(/^Use this agent when/i, 'Use when');
  if (result.length > 250) result = `${result.slice(0, 247)}...`;
  return result;
}

export function rewriteCodexContent(content, options = {}) {
  const {
    currentRouter,
    childToRouter = new Map(),
    commandArguments = false,
  } = options;

  let output = content;

  // Claude plugin slash commands become explicitly invocable Codex skills.
  output = output.replace(/\/axiom:([a-z0-9-]+)/g, (_match, name) =>
    `$${commandToSkillName(name)}`
  );

  // Claude's nested `/skill axiom:<child>` syntax has no Codex equivalent.
  // Route through the generated top-level suite and name the child reference.
  output = output.replace(/\/skill\s+axiom:([a-z0-9-]+)/g, (_match, child) => {
    const router = childToRouter.get(child);
    if (!router) return `the Axiom reference \`${child}\``;
    if (router === currentRouter) return `\`skills/${child}.md\``;
    return `\`$${router}\` (reference \`skills/${child}.md\`)`;
  });

  // Top-level skills are mentioned with `$name` in Codex.
  output = output.replace(/\/skill\s+(axiom-[a-z0-9-]+)/g, (_match, name) => `$${name}`);

  if (commandArguments) {
    // Claude command templates are runtime-expanded before Claude sees them.
    // Codex skills receive the full user prompt instead, so remove executable
    // template blocks and translate prose references to that prompt.
    output = output.replace(/<Task>[\s\S]*?<\/Task>/g, '');
    output = output.replace(/\$ARGUMENTS/g, 'the command arguments in the user\'s prompt');
    output = output
      .replace(/\{\{#if\s+args\.scheme\}\}/g, '')
      .replace(/\{\{#if\s+args\.target\}\}/g, '')
      .replace(/\{\{else\}\}/g, 'If no scheme was provided,')
      .replace(/\{\{\/if\}\}/g, '')
      .replace(/\{\{args\.scheme\}\}/g, 'the requested scheme')
      .replace(/\{\{args\.target\}\}/g, 'the requested target')
      .replace(/^the command arguments in the user's prompt\s*$/gm, '')
      .replace(/Launch that agent using the Task tool with subagent_type set to the agent name/g,
        'Read and follow the linked sibling skill; when parallelism helps, give those instructions to a Codex subagent')
      .replace(/Launch each agent in background[^\n]*/g,
        'Run independent audits with Codex subagents in parallel')
      .replace(/Use TaskOutput tool to retrieve each agent's summary/g,
        'Collect each Codex subagent summary')
      .replace(/Task tool/g, 'Codex subagent workflow')
      .replace(/TaskOutput tool/g, 'Codex subagent result collection');
  }

  // These phrases describe the host agent rather than Anthropic's API/models.
  output = output
    .replace(/Claude Code's native \*\*`Read`\*\* tool/g, 'Codex file-reading tools')
    .replace(/Example invocation Claude should produce:/g, 'Example path Codex should read:')
    .replace(/Questions about Claude Code itself \(use claude-code-guide skill\)/g,
      'Questions about Codex itself (use the official OpenAI documentation)');

  // Claude tool names are prompt guidance, not callable Codex tool identifiers.
  output = output
    .replace(/TaskOutput tool/g, 'Codex subagent result collection')
    .replace(/TaskOutput/g, 'Codex subagent result collection')
    .replace(/Task tool/g, 'Codex subagent workflow')
    .replace(/Agent tool/g, 'Codex subagent workflow')
    .replace(/Agent calls?/g, 'Codex subagents')
    .replace(/auditor agent/g, 'auditor workflow')
    .replace(/`run_in_background:\s*true`/g, 'parallel execution')
    .replace(/`subagent_type`/g, 'the selected specialist profile')
    .replace(/`\*\/\.claude\/\*`, `\*\/\.claude-plugin\/\*`/g,
      '`*/.claude/*`, `*/.claude-plugin/*`, `*/.agents/*`, `*/.codex/*`');

  return output;
}

export function referencedAgentSkills(content, agentToSkill) {
  const found = [];
  for (const [agentName, skillName] of agentToSkill) {
    const escaped = agentName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`).test(content)) {
      found.push({ agentName, skillName });
    }
  }
  return found;
}
