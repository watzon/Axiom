import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const canonical = path.join(root, '.claude-plugin', 'plugins', 'axiom');
const generated = path.join(root, 'axiom-opencode');
const registry = JSON.parse(fs.readFileSync(path.join(generated, 'registry.json'), 'utf8'));

function names(directory: string, extension: string): string[] {
  return fs.readdirSync(directory)
    .filter((name) => name.endsWith(extension))
    .map((name) => path.basename(name, extension))
    .sort();
}

test('generated OpenCode registry exactly covers canonical routers, agents, and commands', () => {
  const routers = fs.readdirSync(path.join(canonical, 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(canonical, 'skills', entry.name, 'SKILL.md')))
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(registry.routers, routers);
  assert.deepEqual(registry.agents.map((agent: any) => agent.id).sort(), names(path.join(canonical, 'agents'), '.md'));
  assert.deepEqual(
    registry.commands.map((command: any) => command.name).sort(),
    names(path.join(canonical, 'commands'), '.md').map((name) => `axiom:${name}`),
  );
});

test('generated OpenCode binaries are byte-identical and executable', () => {
  for (const name of ['xclog', 'xcsym', 'xcui', 'xcprof']) {
    const source = path.join(canonical, 'bin', name);
    const output = path.join(generated, 'bin', name);
    assert.deepEqual(fs.readFileSync(output), fs.readFileSync(source));
    assert.notEqual(fs.statSync(output).mode & 0o111, 0);
  }
});

test('generated skills contain OpenCode-native routing and no Claude skill invocations', () => {
  const router = fs.readFileSync(path.join(generated, 'skills', 'axiom-tools', 'SKILL.md'), 'utf8');
  assert.match(router, /OpenCode v2/);
  assert.match(router, /axiom_xcsym/);
  for (const suite of registry.routers) {
    const content = fs.readFileSync(path.join(generated, 'skills', suite, 'SKILL.md'), 'utf8');
    assert.doesNotMatch(content, /\/skill\s+axiom(?::|-)/);
  }
});

test('generated bundled-tool references use native OpenCode wrappers', () => {
  for (const name of ['xclog', 'xcsym', 'xcui', 'xcprof']) {
    const content = fs.readFileSync(
      path.join(generated, 'skills', 'axiom-tools', 'skills', `${name}-ref.md`),
      'utf8',
    );
    assert.match(content, new RegExp('native `axiom_' + name + '` tool'));
    assert.doesNotMatch(content, /on PATH as a bare command/);
  }
});

test('generated Markdown contains no known Claude-only tool identifiers or stale inventory', () => {
  const files: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const filepath = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(filepath);
      else if (entry.name.endsWith('.md')) files.push(filepath);
    }
  };
  visit(path.join(generated, 'skills'));
  for (const filepath of files) {
    const content = fs.readFileSync(filepath, 'utf8');
    assert.doesNotMatch(content, /\b(?:AskUserQuestion|WebFetch|WebSearch)\b/, filepath);
  }
  for (const command of registry.commands) {
    assert.doesNotMatch(command.template, /\b0 autonomous agents\b/, command.name);
    assert.doesNotMatch(
      command.template,
      /\b(?:AskUserQuestion|WebFetch|WebSearch)\b/,
      command.name,
    );
  }
  for (const agent of registry.agents) {
    assert.doesNotMatch(
      agent.system,
      /\b(?:AskUserQuestion|WebFetch|WebSearch|TaskOutput)\b/,
      agent.id,
    );
  }
});
