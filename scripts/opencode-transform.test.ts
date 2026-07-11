import assert from 'node:assert/strict';
import test from 'node:test';

import {
  appendAgentSkillGuidance,
  conciseAgentDescription,
  openCodeColor,
  openCodeCommandName,
  openCodePermissions,
  rewriteOpenCodeContent,
} from './opencode-transform.js';

test('conciseAgentDescription removes Claude examples and explicit command prose', () => {
  const input = `Use this agent when builds fail.\n\n<example>ignored</example>\nExplicit command: /axiom:fix-build`;
  assert.equal(conciseAgentDescription(input), 'Use when builds fail.');
});

test('openCodePermissions maps every canonical Claude tool to v2 actions', () => {
  assert.deepEqual(openCodePermissions(['Read', 'Grep', 'Bash', 'Agent']), [
    { action: '*', resource: '*', effect: 'deny' },
    { action: 'axiom_xclog', resource: '*', effect: 'allow' },
    { action: 'axiom_xcprof', resource: '*', effect: 'allow' },
    { action: 'axiom_xcsym', resource: '*', effect: 'allow' },
    { action: 'axiom_xcui', resource: '*', effect: 'allow' },
    { action: 'grep', resource: '*', effect: 'allow' },
    { action: 'read', resource: '*', effect: 'allow' },
    { action: 'shell', resource: '*', effect: 'allow' },
    { action: 'skill', resource: '*', effect: 'allow' },
    { action: 'subagent', resource: '*', effect: 'allow' },
  ]);
  assert.throws(() => openCodePermissions(['Task']), /Unsupported Claude agent tool/);
});

test('rewriteOpenCodeContent maps nested and top-level skill syntax', () => {
  const childToRouter = new Map([['build-performance', 'axiom-build']]);
  assert.equal(
    rewriteOpenCodeContent('/skill axiom:build-performance', {
      currentRouter: 'axiom-build',
      childToRouter,
    }),
    '`skills/build-performance.md`',
  );
  assert.equal(
    rewriteOpenCodeContent('/skill axiom:build-performance', {
      currentRouter: 'axiom-swift',
      childToRouter,
    }),
    'the `axiom-build` skill (reference `skills/build-performance.md`)',
  );
  assert.equal(rewriteOpenCodeContent('/skill axiom-build'), 'the `axiom-build` skill');
});

test('rewriteOpenCodeContent preserves native Axiom commands and translates subagent terms', () => {
  const output = rewriteOpenCodeContent('Run /axiom:fix-build with the Task tool, then TaskOutput.');
  assert.match(output, /\/axiom:fix-build/);
  assert.match(output, /subagent tool/);
  assert.match(output, /subagent result collection/);
});

test('command templates replace Claude Task envelopes but keep OpenCode arguments', () => {
  const output = rewriteOpenCodeContent('<Task>{{args.scheme}}</Task>\n$ARGUMENTS', {
    commandTemplate: true,
  });
  assert.doesNotMatch(output, /<Task>|\{\{/);
  assert.match(output, /test-runner/);
  assert.match(output, /\$ARGUMENTS/);
});

test('agent guidance and display helpers produce OpenCode-native values', () => {
  assert.equal(openCodeColor('purple'), 'accent');
  assert.equal(openCodeCommandName('audit'), 'axiom:audit');
  assert.match(appendAgentSkillGuidance('Body', ['axiom-swift']), /`axiom-swift`/);
});

test('rewrites Claude tool names and bare bundled commands for OpenCode', () => {
  const agent = rewriteOpenCodeContent([
    'Run every Glob, Grep, and Read this prompt lists.',
    'Run each Grep pattern as written and perform the Read verifications.',
    'Glob: **/*.swift',
    'Grep for:',
  ].join('\n'));
  assert.match(agent, /Run every glob, grep, and read/);
  assert.match(agent, /^glob:/m);
  assert.match(agent, /^grep for:/m);

  const toolDoc = rewriteOpenCodeContent(
    '`xclog` is on PATH as a bare command (Claude Code 2.1.91+ resolves plugin `bin/` entries automatically). Just run `xclog <subcommand>` — no prefix, no path lookup.',
  );
  assert.match(toolDoc, /native `axiom_xclog` tool/);
  assert.doesNotMatch(toolDoc, /bare command|Claude Code/);
});

test('removes stale inventory and translates explicit Claude-only tool identifiers', () => {
  const output = rewriteOpenCodeContent(
    'You have access to 26 specialized Axiom skills and 0 autonomous agents. Use the AskUserQuestion tool, then WebFetch or WebSearch.',
  );
  assert.match(output, /native router skills and specialist subagents/);
  assert.match(output, /question tool, then webfetch or websearch/);
  assert.doesNotMatch(output, /26 specialized|0 autonomous|AskUserQuestion|WebFetch|WebSearch/);
});
