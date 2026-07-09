import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  agentDescriptionToSkillDescription,
  commandToSkillName,
  referencedAgentSkills,
  rewriteCodexContent,
  sanitizeCodexFrontmatter,
} from './codex-transform.js';

describe('agentDescriptionToSkillDescription', () => {
  it('does not treat a period inside a file extension as a sentence boundary', () => {
    assert.equal(
      agentDescriptionToSkillDescription(
        'Use this agent when the user has a crash log (.ips, .crash, or pasted text). More detail follows.',
      ),
      'Use when the user has a crash log (.ips, .crash, or pasted text).',
    );
  });
});

describe('sanitizeCodexFrontmatter', () => {
  it('drops Claude-only invocation and tool metadata', () => {
    const result = sanitizeCodexFrontmatter({
      name: 'audit',
      description: 'Audit a project',
      license: 'MIT',
      'disable-model-invocation': true,
      'allowed-tools': ['Task'],
      argument: 'area',
    }, 'fallback');
    assert.deepEqual(result, {
      name: 'audit',
      description: 'Audit a project',
      license: 'MIT',
    });
  });
});

describe('rewriteCodexContent', () => {
  const childToRouter = new Map([['build-performance', 'axiom-build']]);

  it('maps Claude command and skill invocation syntax to Codex', () => {
    const result = rewriteCodexContent(
      'Run /axiom:fix-build, then /skill axiom:build-performance and /skill axiom-build.',
      { childToRouter },
    );
    assert.equal(
      result,
      'Run $axiom-command-fix-build, then `$axiom-build` (reference `skills/build-performance.md`) and $axiom-build.',
    );
  });

  it('uses a local child path while rewriting a router suite', () => {
    assert.equal(
      rewriteCodexContent('/skill axiom:build-performance', {
        childToRouter,
        currentRouter: 'axiom-build',
      }),
      '`skills/build-performance.md`',
    );
  });

  it('removes command runtime placeholders that Codex does not expand', () => {
    const result = rewriteCodexContent('$ARGUMENTS {{args.scheme}}', {
      commandArguments: true,
    });
    assert.equal(result, "the command arguments in the user's prompt the requested scheme");
  });

  it('removes Claude Task templates after preserving the surrounding workflow', () => {
    const result = rewriteCodexContent(
      'Before\n<Task>\nsubagent_type: axiom:test-runner\nprompt: |\n  {{args.scheme}}\n</Task>\nAfter',
      { commandArguments: true },
    );
    assert.equal(result, 'Before\n\nAfter');
  });

  it('rewrites Claude tool identifiers as Codex workflow guidance', () => {
    assert.equal(
      rewriteCodexContent('Use the Agent tool with `run_in_background: true`, then TaskOutput.'),
      'Use the Codex subagent workflow with parallel execution, then Codex subagent result collection.',
    );
  });
});

describe('commandToSkillName', () => {
  it('keeps command workflows collision-free from converted agents', () => {
    assert.equal(commandToSkillName('fix-build'), 'axiom-command-fix-build');
  });
});

describe('referencedAgentSkills', () => {
  it('returns only agents named by a command body', () => {
    const found = referencedAgentSkills(
      'Launch memory-auditor and build-fixer.',
      new Map([
        ['memory-auditor', 'axiom-audit-memory'],
        ['build-fixer', 'axiom-fix-build'],
        ['test-runner', 'axiom-run-tests'],
      ]),
    );
    assert.deepEqual(found, [
      { agentName: 'memory-auditor', skillName: 'axiom-audit-memory' },
      { agentName: 'build-fixer', skillName: 'axiom-fix-build' },
    ]);
  });
});
