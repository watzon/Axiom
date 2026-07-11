import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import plugin, { registry } from '../dist/index.js';

function registration(disposed: string[], name: string) {
  return { dispose: async () => { disposed.push(name); } };
}

test('exports a stable OpenCode v2 plugin and complete generated registry', () => {
  assert.equal(plugin.id, 'axiom');
  assert.equal(typeof plugin.setup, 'function');
  assert.deepEqual(registry.counts, {
    routers: 27,
    contentSkills: 261,
    agents: 41,
    commands: 15,
  });
  assert.equal(new Set(registry.routers).size, registry.routers.length);
  assert.equal(new Set(registry.agents.map((agent) => agent.id)).size, registry.agents.length);
  assert.equal(new Set(registry.commands.map((command) => command.name)).size, registry.commands.length);
});

test('setup registers skills, native subagents, commands, CLI tools, and hooks once', async () => {
  const disposed: string[] = [];
  const sources: unknown[] = [];
  const agents = new Map<string, any>();
  const commands = new Map<string, any>();
  const tools: any[] = [];
  let afterHook: ((event: any) => Promise<void>) | undefined;

  const context = {
    agent: {
      list: async () => ({ location: { directory: process.cwd() }, data: [] }),
      transform: async (callback: (draft: any) => void) => {
        callback({
          update: (id: string, update: (agent: any) => void) => {
            const agent = agents.get(id) ?? { id, request: { headers: {}, body: {} }, mode: 'all', hidden: false, permissions: [] };
            update(agent);
            agents.set(id, agent);
          },
        });
        return registration(disposed, 'agents');
      },
    },
    skill: {
      transform: async (callback: (draft: any) => void) => {
        callback({ source: (source: unknown) => sources.push(source) });
        return registration(disposed, 'skills');
      },
    },
    command: {
      transform: async (callback: (draft: any) => void) => {
        callback({
          update: (name: string, update: (command: any) => void) => {
            const command = commands.get(name) ?? { name, template: '' };
            update(command);
            commands.set(name, command);
          },
        });
        return registration(disposed, 'commands');
      },
    },
    tool: {
      transform: async (callback: (draft: any) => void) => {
        callback({ add: (tool: any) => tools.push(tool) });
        return registration(disposed, 'tools');
      },
      hook: async (name: string, callback: (event: any) => Promise<void>) => {
        assert.equal(name, 'execute.after');
        afterHook = callback;
        return registration(disposed, 'hook');
      },
    },
  };

  const cleanup = await plugin.setup(context as any);
  assert.equal(sources.length, 1);
  assert.equal((sources[0] as any).type, 'directory');
  assert.equal(agents.size, 41);
  assert.equal(commands.size, 15);
  assert.equal(tools.length, 4);
  assert.equal(typeof afterHook, 'function');
  assert.ok(agents.get('build-fixer').permissions.some((rule: any) => rule.action === 'shell'));
  assert.equal(commands.get('axiom:fix-build').name, 'axiom:fix-build');
  assert.deepEqual(tools.map((tool) => tool.name), [
    'axiom_xclog',
    'axiom_xcsym',
    'axiom_xcui',
    'axiom_xcprof',
  ]);

  assert.equal(typeof cleanup, 'function');
  await cleanup?.();
  assert.deepEqual(disposed, ['hook', 'tools', 'commands', 'agents', 'skills']);
});

test('advisory shell hook appends matching Axiom guidance without throwing', async () => {
  let hook: ((event: any) => Promise<void>) | undefined;
  const noop = async () => ({ dispose: async () => {} });
  const context = {
    agent: {
      list: async () => ({ location: { directory: process.cwd() }, data: [] }),
      transform: async (callback: (draft: any) => void) => {
        callback({ update: (_id: string, update: (agent: any) => void) => update({ request: { headers: {}, body: {} }, permissions: [] }) });
        return noop();
      },
    },
    skill: { transform: async (callback: (draft: any) => void) => { callback({ source: () => {} }); return noop(); } },
    command: { transform: async (callback: (draft: any) => void) => { callback({ update: (_name: string, update: (command: any) => void) => update({}) }); return noop(); } },
    tool: {
      transform: async (callback: (draft: any) => void) => { callback({ add: () => {} }); return noop(); },
      hook: async (_name: string, callback: (event: any) => Promise<void>) => { hook = callback; return noop(); },
    },
  };
  await plugin.setup(context as any);
  const event = {
    tool: 'shell',
    input: {},
    result: { type: 'text', value: 'error: module Foo not found' },
    output: { structured: {}, content: [{ type: 'text', text: 'error: module Foo not found' }] },
  };
  await hook?.(event);
  assert.match(event.result.value, /axiom:fix-build/);
  assert.equal(event.output.content.length, 2);

  const failed = {
    tool: 'shell',
    input: {},
    result: { type: 'error', value: 'linker command failed' },
  };
  await hook?.(failed);
  assert.equal(failed.result.type, 'error');
  assert.match(failed.result.value, /axiom:fix-build/);
});

test('Swift hook resolves project-relative paths and avoids defaulted relationship false positives', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-opencode-hook-'));
  const filepath = path.join(directory, 'Model.swift');
  fs.writeFileSync(filepath, [
    'struct Example {',
    '  @State var count = 0',
    '  @Relationship',
    '  var children: [Child]',
    '    = []',
    '}',
  ].join('\n'));

  let hook: ((event: any) => Promise<void>) | undefined;
  const noop = async () => ({ dispose: async () => {} });
  const context = {
    agent: { transform: async () => noop() },
    skill: { transform: async () => noop() },
    command: { transform: async () => noop() },
    session: { get: async () => ({ data: { location: { directory } } }) },
    tool: {
      transform: async () => noop(),
      hook: async (_name: string, callback: (event: any) => Promise<void>) => { hook = callback; return noop(); },
    },
  };

  try {
    await plugin.setup(context as any);
    const event = {
      tool: 'edit',
      sessionID: 'ses_test',
      input: { filePath: 'Model.swift' },
      result: { type: 'text', value: 'Edited successfully' },
      output: { structured: {}, content: [{ type: 'text', text: 'Edited successfully' }] },
      outputPaths: [],
    };
    await hook?.(event);
    assert.match(event.result.value, /@State private var/);
    assert.doesNotMatch(event.result.value, /SwiftData guardrail/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
