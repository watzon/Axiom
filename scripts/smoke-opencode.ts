import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const packageDirectory = path.join(root, 'axiom-opencode');
const registry = JSON.parse(fs.readFileSync(path.join(root, 'axiom-opencode', 'registry.json'), 'utf8'));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') return reject(new Error('Could not allocate a local port'));
      server.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}

function waitForPassword(getOutput: () => string, timeoutMs = 15_000): Promise<string> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const match = getOutput().match(/^server password (.+)$/m);
      if (match?.[1]) return resolve(match[1].trim());
      if (Date.now() - start >= timeoutMs) return reject(new Error('Timed out waiting for OpenCode server password'));
      setTimeout(check, 50);
    };
    check();
  });
}

async function api(server: string, password: string, endpoint: string): Promise<string> {
  const authorization = Buffer.from(`opencode:${password}`).toString('base64');
  const response = await fetch(`${server}${endpoint}`, {
    headers: { authorization: `Basic ${authorization}` },
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`OpenCode API ${endpoint} failed (${response.status}):\n${body}`);
  return body;
}

async function waitForAxiomPlugin(server: string, password: string, timeoutMs = 30_000): Promise<string> {
  const start = Date.now();
  let lastBody = '';
  while (Date.now() - start < timeoutMs) {
    lastBody = await api(server, password, '/api/plugin');
    if (data<{ id: string }>(lastBody).some((item) => item.id === 'axiom')) return lastBody;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for the axiom plugin. Last response:\n${lastBody}`);
}

function data<T>(body: string): T[] {
  const parsed = JSON.parse(body) as { data?: T[] };
  if (!Array.isArray(parsed.data)) throw new Error('OpenCode API response did not contain a data array');
  return parsed.data;
}

function missing(items: readonly string[], actual: readonly string[]): string[] {
  const available = new Set(actual);
  return items.filter((item) => !available.has(item));
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-opencode-smoke-'));
const port = await freePort();
const serverUrl = `http://127.0.0.1:${port}`;
const packed = spawnSync('npm', ['pack', packageDirectory, '--json', '--pack-destination', temp], {
  encoding: 'utf8',
  maxBuffer: 4 * 1024 * 1024,
});
if (packed.status !== 0) throw new Error(`npm pack failed:\n${packed.stderr || packed.stdout}`);
const tarball = path.join(temp, JSON.parse(packed.stdout)[0].filename);
const installed = spawnSync(
  'npm',
  ['install', '--ignore-scripts', '--no-audit', '--no-fund', tarball],
  { cwd: temp, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
);
if (installed.status !== 0) throw new Error(`tarball install failed:\n${installed.stderr || installed.stdout}`);
const entrypoint = path.join(temp, 'node_modules', 'axiom-opencode', 'dist', 'index.js');
const isolatedHome = path.join(temp, 'home');
fs.mkdirSync(isolatedHome, { recursive: true });
fs.writeFileSync(path.join(temp, 'opencode.json'), `${JSON.stringify({
  $schema: 'https://opencode.ai/config.json',
  plugins: [entrypoint],
}, null, 2)}\n`);
spawnSync('git', ['init', '-q'], { cwd: temp });

let output = '';
const server = spawn('opencode2', ['serve', '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: temp,
  env: {
    ...process.env,
    HOME: isolatedHome,
    XDG_CACHE_HOME: path.join(isolatedHome, '.cache'),
    XDG_CONFIG_HOME: path.join(isolatedHome, '.config'),
    XDG_DATA_HOME: path.join(isolatedHome, '.local', 'share'),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', (chunk: Buffer) => { output += chunk.toString('utf8'); });
server.stderr.on('data', (chunk: Buffer) => { output += chunk.toString('utf8'); });

try {
  const password = await waitForPassword(() => output);
  await api(serverUrl, password, '/api/agent');
  const plugins = await waitForAxiomPlugin(serverUrl, password);
  const [agents, commands, skills] = await Promise.all([
    api(serverUrl, password, '/api/agent'),
    api(serverUrl, password, '/api/command'),
    api(serverUrl, password, '/api/skill'),
  ]);

  const pluginData = data<{ id: string }>(plugins);
  const agentData = data<{
    id: string;
    mode?: string;
    permissions?: Array<{ action: string; effect: string }>;
    system?: string;
  }>(agents);
  const commandData = data<{ name: string; template?: string }>(commands);
  const skillData = data<{ id: string; location?: string }>(skills);
  const failures = {
    plugin: missing(['axiom'], pluginData.map((item) => item.id)),
    agents: missing(registry.agents.map((item: { id: string }) => item.id), agentData.map((item) => item.id)),
    commands: missing(
      registry.commands.map((item: { name: string }) => item.name),
      commandData.map((item) => item.name),
    ),
    skills: missing(registry.routers, skillData.map((item) => item.id)),
  };
  if (Object.values(failures).some((items) => items.length)) {
    throw new Error(`OpenCode host smoke failed:\n${JSON.stringify(failures, null, 2)}\n\nServer output:\n${output}`);
  }

  const buildFixer = agentData.find((item) => item.id === 'build-fixer');
  if (
    buildFixer?.mode !== 'subagent' ||
    !buildFixer.system?.includes(`Axiom version: ${registry.version}`) ||
    !buildFixer.permissions?.some((rule) => rule.action === '*' && rule.effect === 'deny') ||
    !buildFixer.permissions.some((rule) => rule.action === 'shell' && rule.effect === 'allow')
  ) throw new Error('OpenCode host did not retain the build-fixer subagent configuration');

  const fixBuild = commandData.find((item) => item.name === 'axiom:fix-build');
  if (!fixBuild?.template?.trim()) throw new Error('OpenCode host registered axiom:fix-build without a template');

  const buildSkill = skillData.find((item) => item.id === 'axiom-build');
  if (!buildSkill?.location?.includes(path.join('node_modules', 'axiom-opencode', 'skills'))) {
    throw new Error(`OpenCode host resolved axiom-build outside the installed package: ${buildSkill?.location}`);
  }
  console.log(
    `OpenCode host smoke passed: plugin axiom, ${registry.agents.length} agents, ` +
    `${registry.commands.length} commands, ${registry.routers.length} router skills`,
  );
} finally {
  server.kill('SIGTERM');
  fs.rmSync(temp, { recursive: true, force: true });
}
