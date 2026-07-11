import fs from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';

import {
  appendAgentSkillGuidance,
  conciseAgentDescription,
  openCodeColor,
  openCodeCommandName,
  openCodePermissions,
  rewriteOpenCodeContent,
} from './opencode-transform.js';

const root = path.resolve(import.meta.dirname, '..');
const canonical = path.join(root, '.claude-plugin', 'plugins', 'axiom');
const output = path.join(root, 'axiom-opencode');
const skillsOutput = path.join(output, 'skills');
const binOutput = path.join(output, 'bin');
const registryOutput = path.join(output, 'registry.json');
const manifest = JSON.parse(fs.readFileSync(path.join(canonical, 'claude-code.json'), 'utf8'));

function markdownFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filepath = path.join(directory, entry.name);
    if (entry.isDirectory()) return markdownFiles(filepath);
    return entry.isFile() && entry.name.endsWith('.md') ? [filepath] : [];
  });
}

function childRouterMap(skillsDirectory: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const entry of fs.readdirSync(skillsDirectory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const children = path.join(skillsDirectory, entry.name, 'skills');
    if (!fs.existsSync(children)) continue;
    for (const filepath of markdownFiles(children)) {
      const child = path.basename(filepath, '.md');
      const previous = result.get(child);
      if (previous && previous !== entry.name) {
        throw new Error(`Duplicate Axiom child skill ${child}: ${previous}, ${entry.name}`);
      }
      result.set(child, entry.name);
    }
  }
  return result;
}

function injectOpenCodeToolNote(markdown: string): string {
  const note = [
    '',
    '> **OpenCode v2:** Axiom exposes the bundled CLIs as native tools:',
    '> `axiom_xclog`, `axiom_xcsym`, `axiom_xcui`, and `axiom_xcprof`.',
    '> Pass the documented CLI tokens in each tool\'s `args` array.',
    '',
  ].join('\n');
  const close = markdown.indexOf('\n---', 4);
  if (!markdown.startsWith('---\n') || close === -1) return `${note.trimStart()}${markdown}`;
  const insert = close + 4;
  return `${markdown.slice(0, insert)}${note}${markdown.slice(insert)}`;
}

function title(id: string): string {
  return id.split('-').map((part) => part[0]?.toUpperCase() + part.slice(1)).join(' ');
}

fs.rmSync(skillsOutput, { recursive: true, force: true });
fs.rmSync(binOutput, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });
fs.cpSync(path.join(canonical, 'skills'), skillsOutput, { recursive: true });
fs.cpSync(path.join(canonical, 'bin'), binOutput, { recursive: true, preserveTimestamps: false });

const childToRouter = childRouterMap(path.join(canonical, 'skills'));
for (const filepath of markdownFiles(skillsOutput)) {
  const relative = path.relative(skillsOutput, filepath);
  const currentRouter = relative.split(path.sep)[0];
  let content = fs.readFileSync(filepath, 'utf8');
  content = rewriteOpenCodeContent(content, { currentRouter, childToRouter });
  if (currentRouter === 'axiom-tools') content = injectOpenCodeToolNote(content);
  content = content.replace(/^[\t ]+$/gm, '').replace(/\n+$/, '\n');
  fs.writeFileSync(filepath, content);
}

const agents = fs.readdirSync(path.join(canonical, 'agents'))
  .filter((name) => name.endsWith('.md'))
  .sort()
  .map((filename) => {
    const id = path.basename(filename, '.md');
    const parsed = matter(fs.readFileSync(path.join(canonical, 'agents', filename), 'utf8'));
    const skills = Array.isArray(parsed.data.skills) ? parsed.data.skills.map(String) : [];
    const tools = Array.isArray(parsed.data.tools) ? parsed.data.tools.map(String) : [];
    return {
      id,
      name: title(id),
      description: conciseAgentDescription(parsed.data.description),
      mode: 'subagent',
      hidden: false,
      color: openCodeColor(String(parsed.data.color ?? 'purple')),
      permissions: openCodePermissions(tools),
      system: appendAgentSkillGuidance(
        rewriteOpenCodeContent(parsed.content, { childToRouter }),
        skills,
      ),
    };
  });

const commands = fs.readdirSync(path.join(canonical, 'commands'))
  .filter((name) => name.endsWith('.md'))
  .sort()
  .map((filename) => {
    const id = path.basename(filename, '.md');
    const parsed = matter(fs.readFileSync(path.join(canonical, 'commands', filename), 'utf8'));
    return {
      name: openCodeCommandName(id),
      description: String(parsed.data.description ?? `Run the Axiom ${id} workflow.`),
      template: rewriteOpenCodeContent(parsed.content, {
        childToRouter,
        commandTemplate: true,
      }).trim(),
    };
  });

const routers = fs.readdirSync(path.join(canonical, 'skills'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(canonical, 'skills', entry.name, 'SKILL.md')))
  .map((entry) => entry.name)
  .sort();

const registry = {
  version: manifest.version,
  counts: {
    routers: routers.length,
    contentSkills: childToRouter.size,
    agents: agents.length,
    commands: commands.length,
  },
  routers,
  agents,
  commands,
};
fs.writeFileSync(registryOutput, `${JSON.stringify(registry, null, 2)}\n`);

for (const executable of fs.readdirSync(binOutput)) {
  fs.chmodSync(path.join(binOutput, executable), 0o755);
}

console.log(
  `Built axiom-opencode ${manifest.version}: ${routers.length} routers, ` +
  `${childToRouter.size} content skills, ${agents.length} agents, ${commands.length} commands`,
);
