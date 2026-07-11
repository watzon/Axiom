// OpenCode v2-specific transforms used by the generated Axiom plugin.
// Keep this module dependency-free so unit tests can exercise the migration
// contract without building the package.

const TOOL_ACTIONS = new Map([
  ['Agent', 'subagent'],
  ['Bash', 'shell'],
  ['Edit', 'edit'],
  ['Glob', 'glob'],
  ['Grep', 'grep'],
  ['Read', 'read'],
  ['Write', 'edit'],
]);

const COLOR_MAP = new Map([
  ['blue', 'info'],
  ['cyan', 'info'],
  ['green', 'success'],
  ['magenta', 'accent'],
  ['orange', 'warning'],
  ['purple', 'accent'],
  ['red', 'error'],
  ['yellow', 'warning'],
]);

export function conciseAgentDescription(description) {
  const clean = String(description ?? '')
    .replace(/<example>[\s\S]*?<\/example>/g, '')
    .replace(/Explicit command:.*$/gm, '')
    .trim();
  const firstSentence = clean.match(/^.*?\.(?=\s|$)/s)?.[0] || clean.split('\n')[0] || '';
  let result = firstSentence.trim().replace(/^Use this agent when/i, 'Use when');
  if (result.length > 300) result = `${result.slice(0, 297)}...`;
  return result;
}

export function openCodeColor(color) {
  return COLOR_MAP.get(color) ?? 'accent';
}

export function openCodePermissions(tools = []) {
  const actions = new Set(['skill']);
  for (const tool of tools) {
    const action = TOOL_ACTIONS.get(tool);
    if (!action) throw new Error(`Unsupported Claude agent tool for OpenCode: ${tool}`);
    actions.add(action);
    if (action === 'shell') {
      actions.add('axiom_xclog');
      actions.add('axiom_xcsym');
      actions.add('axiom_xcui');
      actions.add('axiom_xcprof');
    }
  }
  return [
    { action: '*', resource: '*', effect: 'deny' },
    ...[...actions].sort().map((action) => ({ action, resource: '*', effect: 'allow' })),
  ];
}

export function rewriteOpenCodeContent(content, options = {}) {
  const {
    currentRouter,
    childToRouter = new Map(),
    commandTemplate = false,
  } = options;

  let output = String(content ?? '');

  output = output.replace(/\/skill\s+axiom:([a-z0-9-]+)/g, (_match, child) => {
    const router = childToRouter.get(child);
    if (!router) return `the Axiom reference \`${child}\``;
    if (router === currentRouter) return `\`skills/${child}.md\``;
    return `the \`${router}\` skill (reference \`skills/${child}.md\`)`;
  });
  output = output.replace(/\/skill\s+(axiom-[a-z0-9-]+)/g, (_match, name) =>
    `the \`${name}\` skill`);

  if (commandTemplate) {
    output = output.replace(/<Task>[\s\S]*?<\/Task>/g,
      'Launch the `test-runner` subagent with the command arguments in `$ARGUMENTS`, then follow its verified result.');
  }

  output = output
    .replace(/(with|have) access to \d+ specialized Axiom skills and \d+ autonomous agents/g,
      "$1 access to Axiom's native router skills and specialist subagents")
    .replace(/\bAskUserQuestion\b/g, 'question')
    .replace(/\bWebFetch\b/g, 'webfetch')
    .replace(/\bWebSearch\b/g, 'websearch')
    .replace(/Run every Glob, Grep, and Read/g, 'Run every glob, grep, and read')
    .replace(/Run each Grep/g, 'Run each grep')
    .replace(/the Read verifications/g, 'the read verifications')
    .replace(/^Glob:/gm, 'glob:')
    .replace(/^Grep for:/gm, 'grep for:')
    .replace(/TaskOutput tool/g, 'subagent result collection')
    .replace(/TaskOutput/g, 'subagent result collection')
    .replace(/Task tool/g, 'subagent tool')
    .replace(/Agent tool/g, 'subagent tool')
    .replace(/Agent calls?/g, 'subagent calls')
    .replace(/`run_in_background:\s*true`/g, 'background subagent execution')
    .replace(/`subagent_type`/g, 'the selected subagent')
    .replace(/Claude Code's native \*\*`Read`\*\* tool/g, 'OpenCode\'s native **`read`** tool')
    .replace(/Questions about Claude Code itself \(use claude-code-guide skill\)/g,
      'Questions about OpenCode itself (use the official OpenCode v2 documentation)')
    .replace(
      /- \*\*Claude Code\*\* — `xcprof` is on PATH as a bare command \(plugin `bin\/` is auto-resolved\)\. Run `xcprof <subcommand>`\. The examples below use this CLI syntax\.\n- \*\*MCP clients \(Codex, Cursor, …\)\*\* — four wrapper tools \(xcprof is currently the only Axiom bin tool exposed over MCP\)\./,
      '- **OpenCode v2** — call the native `axiom_xcprof` tool and pass the tokens after `xcprof` in its `args` array. The examples below show the equivalent CLI syntax.',
    )
    .replace(
      /`xcui` is on PATH as a bare command \(plugin `bin\/` is auto-resolved\)\. Run `xcui <subcommand>`\./,
      'In OpenCode v2, call the native `axiom_xcui` tool and pass the tokens after `xcui` in its `args` array. The examples below show the equivalent CLI syntax.',
    )
    .replace(
      /`xclog` is on PATH as a bare command \(Claude Code 2\.1\.91\+ resolves plugin `bin\/` entries automatically\)\. Just run `xclog <subcommand>` — no prefix, no path lookup\./,
      'In OpenCode v2, call the native `axiom_xclog` tool and pass the tokens after `xclog` in its `args` array. The examples below show the equivalent CLI syntax.',
    )
    .replace(
      /`xcsym` is on PATH as a bare command \(Claude Code 2\.1\.91\+ resolves plugin `bin\/` entries automatically\)\. Just run `xcsym <subcommand>` — no prefix, no path lookup\./,
      'In OpenCode v2, call the native `axiom_xcsym` tool and pass the tokens after `xcsym` in its `args` array. The examples below show the equivalent CLI syntax.',
    )
    .replace(/`\*\/\.claude\/\*`, `\*\/\.claude-plugin\/\*`/g,
      '`*/.claude/*`, `*/.claude-plugin/*`, `*/.opencode/*`');

  return output;
}

export function appendAgentSkillGuidance(content, skills = []) {
  if (!skills.length) return content;
  return `${content.trim()}\n\n## OpenCode skill context\n\nBefore starting, load these Axiom skills with the \`skill\` tool: ${skills
    .map((skill) => `\`${skill}\``)
    .join(', ')}.\n`;
}

export function openCodeCommandName(commandName) {
  return `axiom:${commandName}`;
}
