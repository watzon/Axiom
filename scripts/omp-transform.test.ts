import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import matter from 'gray-matter';
import {
  CLAUDE_ONLY_AGENT_KEYS,
  CLAUDE_TO_OMP_TOOLS,
  EXPECTED_OMP_COUNTS,
  OMP_CODING_AGENT_PACKAGE,
  OMP_CODING_AGENT_VERSION,
  buildOmpSystemPromptParts,
  collectSkillUriPaths,
  createSkillInventory,
  expandOmpCommandArgs,
  mapClaudeTool,
  mapClaudeTools,
  resolveAgentSpawns,
  resolveSkillUriPath,
  rewriteNamedArgsToPositional,
  rewriteOmpContent,
  sourceDeclaresSpawnTools,
  transformAgentDocument,
  transformAgentFrontmatter,
  transformCommandDocument,
  transformCommandFrontmatter,
  validateSkillUris,
} from './omp-transform.js';

const matterApi = {
  parse(raw: string) {
    const parsed = matter(raw);
    return {
      data: parsed.data as Record<string, unknown>,
      content: parsed.content,
    };
  },
  stringify(content: string, data: Record<string, unknown>) {
    return matter.stringify(content, data);
  },
};

const sampleInventory = createSkillInventory(
  ['axiom-build', 'axiom-concurrency', 'axiom-performance', 'axiom-testing'],
  [
    ['build-performance', 'axiom-build'],
    ['build-debugging', 'axiom-build'],
    ['lldb', 'axiom-build'],
    ['swift-concurrency', 'axiom-concurrency'],
  ],
);

describe('EXPECTED_OMP_COUNTS', () => {
  it('locks the canonical component counts the generator asserts', () => {
    assert.deepEqual(EXPECTED_OMP_COUNTS, {
      skills: 27,
      agents: 41,
      commands: 15,
    });
  });
});

describe('OMP package pin', () => {
  it('targets current @oh-my-pi/pi-coding-agent for generated types', () => {
    assert.equal(OMP_CODING_AGENT_PACKAGE, '@oh-my-pi/pi-coding-agent');
    assert.equal(OMP_CODING_AGENT_VERSION, '16.4.5');
  });
});

describe('mapClaudeTool', () => {
  it('maps every declared Claude tool to its OMP lowercase form', () => {
    for (const [claude, omp] of Object.entries(CLAUDE_TO_OMP_TOOLS)) {
      assert.equal(mapClaudeTool(claude), omp);
    }
  });

  it('maps WebFetch and WebSearch to web_search', () => {
    assert.equal(mapClaudeTool('WebFetch'), 'web_search');
    assert.equal(mapClaudeTool('WebSearch'), 'web_search');
  });

  it('maps Agent and Task to task', () => {
    assert.equal(mapClaudeTool('Agent'), 'task');
    assert.equal(mapClaudeTool('Task'), 'task');
  });

  it('lowercases unknown tools without inventing a mapping', () => {
    assert.equal(mapClaudeTool('NotebookEdit'), 'notebookedit');
  });
});

describe('mapClaudeTools', () => {
  it('preserves order, lowercases, and de-duplicates Agent/Task → task', () => {
    assert.deepEqual(
      mapClaudeTools(['Glob', 'Grep', 'Read', 'Agent', 'Task', 'Write']),
      ['glob', 'grep', 'read', 'task', 'write'],
    );
  });

  it('returns undefined for non-arrays', () => {
    assert.equal(mapClaudeTools(undefined), undefined);
    assert.equal(mapClaudeTools('Bash'), undefined);
  });
});

describe('buildOmpSystemPromptParts', () => {
  it('preserves existing array parts and appends session + routing as distinct ordered entries', () => {
    const parts = buildOmpSystemPromptParts(
      ['base-a', 'base-b'],
      'session-context',
      'routing-context',
    );
    assert.deepEqual(parts, ['base-a', 'base-b', 'session-context', 'routing-context']);
  });

  it('wraps a legacy string systemPrompt into a single leading part', () => {
    assert.deepEqual(
      buildOmpSystemPromptParts('legacy-base', 'session', null),
      ['legacy-base', 'session'],
    );
  });

  it('skips null contexts without collapsing the base array', () => {
    assert.deepEqual(
      buildOmpSystemPromptParts(['only-base'], null, undefined),
      ['only-base'],
    );
  });
});

describe('resolveAgentSpawns', () => {
  it('emits unrestricted * when Agent/Task are declared without an allowlist', () => {
    assert.equal(sourceDeclaresSpawnTools(['Glob', 'Agent']), true);
    assert.equal(resolveAgentSpawns('orchestrator', ['Agent']), '*');
  });

  it('prefers explicit spawnable auditor names for health-check-style agents', () => {
    const spawns = resolveAgentSpawns(
      'health-check',
      ['Glob', 'Grep', 'Read', 'Write', 'Agent'],
      {
        spawnableAgents: [
          'memory-auditor',
          'accessibility-auditor',
          'health-check', // self is filtered out
        ],
      },
    );
    assert.deepEqual(spawns, ['memory-auditor', 'accessibility-auditor']);
  });

  it('omits spawns when the agent cannot launch subagents', () => {
    assert.equal(resolveAgentSpawns('memory-auditor', ['Glob', 'Read']), undefined);
  });
});

describe('transformAgentFrontmatter', () => {
  it('preserves name/description, maps tools, emits autoloadSkills, drops Claude-only keys', () => {
    const result = transformAgentFrontmatter({
      name: 'memory-auditor',
      description: 'Use this agent when scanning for leaks.',
      model: 'sonnet',
      color: 'red',
      background: true,
      tools: ['Glob', 'Grep', 'Read'],
      skills: ['axiom-performance'],
      hooks: { PreToolUse: [] },
      mcp: { category: 'auditing' },
      'exempt-from-routing': true,
    }, 'fallback');

    assert.deepEqual(result, {
      name: 'memory-auditor',
      description: 'Use this agent when scanning for leaks.',
      tools: ['glob', 'grep', 'read'],
      autoloadSkills: ['axiom-performance'],
    });

    for (const key of CLAUDE_ONLY_AGENT_KEYS) {
      assert.equal(Object.prototype.hasOwnProperty.call(result, key), false, key);
    }
    assert.equal(Object.prototype.hasOwnProperty.call(result, 'skills'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(result, 'spawns'), false);
  });

  it('maps Agent tool to task, emits spawns, and uses fallback name when missing', () => {
    const result = transformAgentFrontmatter({
      description: 'Orchestrator',
      tools: ['Glob', 'Grep', 'Read', 'Write', 'Agent'],
      skills: ['axiom-build'],
    }, 'health-check', {
      spawnableAgents: ['memory-auditor', 'concurrency-auditor'],
    });

    assert.equal(result.name, 'health-check');
    assert.deepEqual(result.tools, ['glob', 'grep', 'read', 'write', 'task']);
    assert.deepEqual(result.autoloadSkills, ['axiom-build']);
    assert.deepEqual(result.spawns, ['memory-auditor', 'concurrency-auditor']);
  });

  it('rewrites /axiom: inside agent description frontmatter', () => {
    const result = transformAgentFrontmatter({
      name: 'build-fixer',
      description: 'Explicit command: `/axiom:fix-build`',
      tools: ['Read'],
    }, 'build-fixer');
    assert.equal(result.description, 'Explicit command: `/axiom-fix-build`');
    assert.equal(String(result.description).includes('/axiom:'), false);
  });

  it('emits spawns: * when Agent is declared without an auditor allowlist', () => {
    const result = transformAgentFrontmatter({
      name: 'launcher',
      description: 'Launches tasks',
      tools: ['Task'],
    }, 'launcher');
    assert.equal(result.spawns, '*');
  });

  it('omits autoloadSkills and tools when source has none', () => {
    const result = transformAgentFrontmatter({
      name: 'minimal',
      description: 'Minimal agent',
    }, 'minimal');
    assert.deepEqual(result, {
      name: 'minimal',
      description: 'Minimal agent',
    });
  });
});

describe('transformCommandFrontmatter', () => {
  it('drops Claude invocation allowlists and named argument schemas', () => {
    const result = transformCommandFrontmatter({
      name: 'run-tests',
      description: 'Run XCUITests',
      'disable-model-invocation': true,
      allowed_tools: ['Task'],
      arguments: [
        { name: 'scheme', required: false },
      ],
    }, 'run-tests');

    assert.deepEqual(result, {
      name: 'run-tests',
      description: 'Run XCUITests',
    });
  });

  it('keeps description-only command frontmatter without inventing a name', () => {
    const result = transformCommandFrontmatter({
      description: 'Smart audit selector',
      argument: 'area (optional)',
      'disable-model-invocation': true,
    }, 'audit');

    assert.deepEqual(result, {
      description: 'Smart audit selector',
    });
  });
});

describe('skill URI resolution', () => {
  it('resolves nested axiom:child against the owning top-level skill path', () => {
    assert.equal(
      resolveSkillUriPath('axiom:build-performance', sampleInventory),
      'axiom-build/skills/build-performance.md',
    );
    assert.equal(
      resolveSkillUriPath('axiom-build', sampleInventory),
      'axiom-build',
    );
  });

  it('never invents a nonexistent top-level root for unknown children', () => {
    assert.equal(resolveSkillUriPath('axiom:not-a-real-skill', sampleInventory), null);
    assert.equal(resolveSkillUriPath('build-performance', sampleInventory),
      'axiom-build/skills/build-performance.md');
  });

  it('validates that every skill:// root/path exists in the inventory', () => {
    const good = 'read skill://axiom-build/skills/build-performance.md and skill://axiom-concurrency';
    assert.deepEqual(validateSkillUris(good, sampleInventory), {
      ok: true,
      unresolved: [],
    });
    const bad = 'read skill://build-performance and skill://axiom-missing/skills/x.md';
    const result = validateSkillUris(bad, sampleInventory);
    assert.equal(result.ok, false);
    assert.deepEqual(result.unresolved, [
      'build-performance',
      'axiom-missing/skills/x.md',
    ]);
  });
});

describe('rewriteOmpContent', () => {
  it('rewrites Skill tool and /skill invocations to inventory-resolved skill:// URIs', () => {
    const input = [
      '2. **Invoke matching skill** using the Skill tool',
      '```bash',
      '/skill axiom:build-performance',
      '```',
      'Also open /skill axiom-build for the suite.',
    ].join('\n');

    const result = rewriteOmpContent(input, { inventory: sampleInventory });
    assert.match(result, /via `read skill:\/\/\.\.\.`/);
    assert.match(result, /read skill:\/\/axiom-build\/skills\/build-performance\.md/);
    assert.match(result, /read skill:\/\/axiom-build\b/);
    assert.equal(result.includes('/skill '), false);
    assert.equal(result.includes('Skill tool'), false);
    assert.equal(result.includes('skill://build-performance'), false);
    assert.deepEqual(validateSkillUris(result, sampleInventory).ok, true);
  });

  it('rewrites /axiom: command forms to /axiom-* aliases', () => {
    const result = rewriteOmpContent(
      'Users can invoke `/axiom:fix-build` or `/axiom:audit memory`.',
      { inventory: sampleInventory },
    );
    assert.match(result, /\/axiom-fix-build/);
    assert.match(result, /\/axiom-audit memory/);
    assert.equal(result.includes('/axiom:'), false);
  });

  it('rewrites Task tool / Agent tool wording without touching Swift Task prose', () => {
    const input = [
      'Launch that agent using the Task tool with subagent_type set to the agent name',
      'Use the Agent tool with `run_in_background: true` for each selected auditor.',
      'Use TaskOutput to collect the summary from each background agent launched in Phase 2.',
      'Detects unsafe Task captures and actor isolation problems.',
    ].join('\n');

    const result = rewriteOmpContent(input);
    assert.match(result, /Launch that agent using the task tool/);
    assert.match(result, /Use the task tool with non-blocking parallel execution/);
    assert.match(result, /Collect the summary from each background task/);
    // Swift concurrency prose must survive.
    assert.match(result, /unsafe Task captures/);
    assert.equal(result.includes('Task tool'), false);
    assert.equal(result.includes('Agent tool'), false);
    assert.equal(result.includes('TaskOutput'), false);
  });

  it('rewrites <Task> templates into task-tool launch guidance and keeps prompt body', () => {
    const input = [
      'Launch the test-runner agent to:',
      '',
      '<Task>',
      'subagent_type: axiom:test-runner',
      'prompt: |',
      '  {{#if args.scheme}}',
      '  Run the UI tests for scheme "{{args.scheme}}".',
      '  {{else}}',
      '  Discover available test schemes.',
      '  {{/if}}',
      '</Task>',
      '',
      'Pass $ARGUMENTS through.',
    ].join('\n');

    const result = rewriteOmpContent(input, { commandArguments: true });
    assert.match(result, /Launch the `test-runner` agent with the task tool:/);
    assert.match(result, /\$1/);
    assert.match(result, /\$ARGUMENTS/);
    assert.equal(result.includes('<Task>'), false);
    assert.equal(result.includes('subagent_type'), false);
    assert.equal(result.includes('args.scheme'), false);
  });

  it('preserves $ARGUMENTS in command workflows', () => {
    const result = rewriteOmpContent(
      'If $ARGUMENTS is "all" → Launch the `health-check` agent.\n\n$ARGUMENTS\n',
    );
    assert.match(result, /\$ARGUMENTS is "all"/);
    assert.match(result, /^\$ARGUMENTS$/m);
  });

  it('leaves no unsupported /skill space or /axiom: forms after rewrite', () => {
    const input = [
      '/skill axiom:build-performance',
      '/skill axiom-concurrency',
      'See `/axiom:health-check` and `/axiom:run-tests`.',
    ].join('\n');
    const result = rewriteOmpContent(input, { inventory: sampleInventory });
    assert.equal(/(?<!\w)\/skill\s+/.test(result), false);
    assert.equal(result.includes('/axiom:'), false);
    for (const uri of collectSkillUriPaths(result)) {
      assert.equal(uri.startsWith('axiom-'), true, uri);
    }
  });
});

describe('run-tests positional arg propagation', () => {
  it('translates named args.scheme/target templates to $1/$2/$ARGUMENTS', () => {
    const template = [
      '{{#if args.scheme}}',
      'Run the UI tests for scheme "{{args.scheme}}"{{#if args.target}} targeting {{args.target}}{{/if}}.',
      '{{else}}',
      'Discover available test schemes and run UI tests.',
      '{{/if}}',
    ].join('\n');

    const rewritten = rewriteNamedArgsToPositional(template);
    assert.equal(rewritten.includes('args.scheme'), false);
    assert.equal(rewritten.includes('args.target'), false);
    assert.match(rewritten, /\$1/);
    assert.match(rewritten, /\$2/);

    const expanded = expandOmpCommandArgs(
      rewritten,
      ['MyAppUITests', 'LoginTests/testLogin'],
    );
    assert.match(expanded, /MyAppUITests/);
    assert.match(expanded, /LoginTests\/testLogin/);
    assert.equal(expanded.includes('$1'), false);
  });

  it('expands the full run-tests command body with OMP positional args', () => {
    const raw = `---
name: run-tests
description: Run XCUITests
disable-model-invocation: true
arguments:
  - name: scheme
    required: false
  - name: target
    required: false
allowed_tools:
  - Task
---

# Run Tests

$ARGUMENTS

<Task>
subagent_type: axiom:test-runner
prompt: |
  {{#if args.scheme}}
  Run the UI tests for scheme "{{args.scheme}}"{{#if args.target}} targeting {{args.target}}{{/if}}.
  {{else}}
  Discover available test schemes.
  {{/if}}
</Task>
`;

    const out = transformCommandDocument(raw, 'run-tests', matterApi, {
      inventory: sampleInventory,
    });
    const parsed = matter(out);
    assert.equal(parsed.data.arguments, undefined);
    assert.equal(parsed.data.allowed_tools, undefined);

    const expanded = expandOmpCommandArgs(
      parsed.content,
      ['MyScheme', 'LoginTests/testLogin'],
    );
    assert.match(expanded, /MyScheme/);
    assert.match(expanded, /LoginTests\/testLogin/);
    assert.match(expanded, /Launch the `test-runner` agent with the task tool:/);
    assert.equal(expanded.includes('args.scheme'), false);
    assert.equal(expanded.includes('{{'), false);
  });
});

describe('transformAgentDocument', () => {
  it('produces OMP agent markdown with mapped frontmatter, spawns, and rewritten body', () => {
    const raw = `---
name: health-check
description: |
  Full project audit orchestrator.
model: sonnet
background: false
color: green
tools:
  - Glob
  - Grep
  - Read
  - Write
  - Agent
skills:
  - axiom-build
---

# Health Check

Use the Agent tool with \`run_in_background: true\` for each auditor.
Use TaskOutput to collect the summary from each background agent.
Explicit command: \`/axiom:health-check\`
`;

    const out = transformAgentDocument(raw, 'health-check', matterApi, {
      spawnableAgents: ['memory-auditor', 'accessibility-auditor'],
      inventory: sampleInventory,
    });
    const parsed = matter(out);

    assert.equal(parsed.data.name, 'health-check');
    assert.deepEqual(parsed.data.tools, ['glob', 'grep', 'read', 'write', 'task']);
    assert.deepEqual(parsed.data.autoloadSkills, ['axiom-build']);
    assert.deepEqual(parsed.data.spawns, ['memory-auditor', 'accessibility-auditor']);
    assert.equal(parsed.data.model, undefined);
    assert.equal(parsed.data.color, undefined);
    assert.equal(parsed.data.skills, undefined);
    assert.equal(parsed.data.hooks, undefined);
    assert.match(parsed.content, /task tool with non-blocking parallel execution/);
    assert.match(parsed.content, /Collect the summary from each background task/);
    assert.match(parsed.content, /\/axiom-health-check/);
    assert.equal(parsed.content.includes('/axiom:'), false);
  });
});

describe('transformCommandDocument', () => {
  it('keeps command workflow structure, rewrites Task blocks, preserves $ARGUMENTS', () => {
    const raw = `---
name: run-tests
description: Run XCUITests
disable-model-invocation: true
allowed_tools:
  - Task
---

# Run Tests

$ARGUMENTS

<Task>
subagent_type: axiom:test-runner
prompt: |
  Run tests for {{args.scheme}}.
</Task>
`;

    const out = transformCommandDocument(raw, 'run-tests', matterApi, {
      inventory: sampleInventory,
    });
    const parsed = matter(out);

    assert.equal(parsed.data.name, 'run-tests');
    assert.equal(parsed.data.description, 'Run XCUITests');
    assert.equal(parsed.data['disable-model-invocation'], undefined);
    assert.equal(parsed.data.allowed_tools, undefined);
    assert.match(parsed.content, /\$ARGUMENTS/);
    assert.match(parsed.content, /Launch the `test-runner` agent with the task tool:/);
    assert.match(parsed.content, /Run tests for \$1/);
    assert.equal(parsed.content.includes('<Task>'), false);
    assert.equal(parsed.content.includes('args.scheme'), false);
  });

  it('resolves optimize-build nested skill refs to axiom-build child paths', () => {
    const raw = `---
name: optimize-build
description: Scan build performance
---

\`\`\`bash
/skill axiom:build-performance
\`\`\`
`;
    const out = transformCommandDocument(raw, 'optimize-build', matterApi, {
      inventory: sampleInventory,
    });
    assert.match(out, /skill:\/\/axiom-build\/skills\/build-performance\.md/);
    assert.equal(out.includes('skill://build-performance'), false);
    assert.deepEqual(validateSkillUris(out, sampleInventory).ok, true);
  });
});
