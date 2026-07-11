import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Plugin } from '@opencode-ai/plugin/v2';
import { createBoundedOutput } from './bounded-output.js';
const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const registry = JSON.parse(fs.readFileSync(path.join(packageRoot, 'registry.json'), 'utf8'));
const skillsPath = path.join(packageRoot, 'skills');
const binPath = path.join(packageRoot, 'bin');
const cliTools = [
    ['xclog', 'Capture and inspect iOS Simulator or device console logs with Axiom xclog.'],
    ['xcsym', 'Symbolicate, verify, and triage Apple crash reports with Axiom xcsym.'],
    ['xcui', 'Drive and validate Simulator UI and accessibility with Axiom xcui.'],
    ['xcprof', 'Record, analyze, and compare Xcode performance traces with Axiom xcprof.'],
];
function runCli(tool, args, cwd) {
    return new Promise((resolve, reject) => {
        const child = spawn(path.join(binPath, tool), args, {
            cwd,
            env: process.env,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        const stdout = createBoundedOutput();
        const stderr = createBoundedOutput();
        let timedOut = false;
        let forceKill;
        const timer = setTimeout(() => {
            timedOut = true;
            child.kill('SIGTERM');
            forceKill = setTimeout(() => child.kill('SIGKILL'), 2_000);
        }, 5 * 60_000);
        child.stdout.on('data', stdout.append);
        child.stderr.on('data', stderr.append);
        child.on('error', (error) => {
            clearTimeout(timer);
            if (forceKill)
                clearTimeout(forceKill);
            reject(error);
        });
        child.on('close', (exitCode, signal) => {
            clearTimeout(timer);
            if (forceKill)
                clearTimeout(forceKill);
            resolve({
                tool,
                args,
                exitCode,
                signal,
                stdout: stdout.text(),
                stderr: stderr.text(),
                stdoutBytes: stdout.byteLength(),
                stderrBytes: stderr.byteLength(),
                stdoutTruncated: stdout.truncated(),
                stderrTruncated: stderr.truncated(),
                timedOut,
            });
        });
    });
}
function cliText(result) {
    let status = `exited with code ${result.exitCode ?? 'unknown'}`;
    if (result.timedOut)
        status = 'timed out after 300 seconds';
    else if (result.signal)
        status = `terminated by ${result.signal}`;
    return [
        `${result.tool} ${status}.`,
        result.stdout && `stdout:\n${result.stdout.trimEnd()}`,
        result.stderr && `stderr:\n${result.stderr.trimEnd()}`,
    ].filter(Boolean).join('\n\n');
}
function stringArray(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return null;
    const args = value.args;
    if (!Array.isArray(args) || args.some((item) => typeof item !== 'string'))
        return null;
    return args;
}
function inputPath(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
        return undefined;
    const record = input;
    const value = record.path ?? record.filePath ?? record.file_path;
    return typeof value === 'string' ? value : undefined;
}
function crashHint(filepath) {
    if (filepath.endsWith('.ips') || filepath.endsWith('.crash')) {
        return `Axiom crash routing: analyze this report with the \`axiom_xcsym\` tool before relying on raw text. Pass \`["crash", "--format=summary", ${JSON.stringify(filepath)}]\` as its args.`;
    }
    if (filepath.endsWith('.xccrashpoint') || filepath.includes('.xccrashpoint/')) {
        return 'Axiom crash routing: this path is part of an .xccrashpoint bundle. Locate its Filters/*/Logs/*.crash payload, then run it through `axiom_xcsym`.';
    }
    return null;
}
function swiftWarning(source) {
    const state = [];
    const relationships = [];
    const lines = source.split('\n');
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index] ?? '';
        if (/@State\s+var\b/.test(line) &&
            !/(private|fileprivate|internal|public|package|open)\s+@State|@State\s+(private|fileprivate|internal|public|package|open)/.test(line) &&
            !/\/\/.*@State\s+var|".*@State\s+var|\/\/\s*axiom-ignore/.test(line))
            state.push(`L${index + 1}: ${line.trim()}`);
        if (!line.includes('@Relationship'))
            continue;
        const stripped = line.replace(/^\s+/, '');
        if (stripped.startsWith('//') || stripped.startsWith('*'))
            continue;
        const relationshipIndex = line.indexOf('@Relationship');
        const commentIndex = line.indexOf('//');
        if (commentIndex !== -1 && commentIndex < relationshipIndex)
            continue;
        if (line.slice(0, relationshipIndex).includes('"') || line.includes('axiom-ignore'))
            continue;
        let declaration = line.slice(relationshipIndex);
        let declarationLine = index;
        while (!declaration.includes('var ') && declarationLine + 1 < lines.length && declarationLine - index < 3) {
            declarationLine += 1;
            const next = lines[declarationLine] ?? '';
            if (next.trim() === '' || next.includes('axiom-ignore')) {
                declaration = '';
                break;
            }
            declaration += ` ${next.trim()}`;
        }
        if (!/var\s+\w+\s*:\s*\[[^\]:]+\]/.test(declaration))
            continue;
        if (/\]\s*\?/.test(declaration))
            continue;
        const defaultedOnNextLine = /^\s*=/.test(lines[declarationLine + 1] ?? '');
        if (/\]\s*=/.test(declaration) || defaultedOnNextLine)
            continue;
        relationships.push(`L${index + 1}: ${line.trim()}`);
    }
    const sections = [];
    if (state.length)
        sections.push(`Axiom Swift guardrail: use an explicit access level such as \`@State private var\`.\n${state.slice(0, 3).join('\n')}`);
    if (relationships.length)
        sections.push(`Axiom SwiftData guardrail: initialize to-many \`@Relationship\` properties with \`= []\`.\n${relationships.slice(0, 3).join('\n')}`);
    return sections.length ? sections.join('\n\n') : null;
}
const shellHints = [
    [/Unable to simultaneously satisfy constraints/, 'Auto Layout conflict — load the `axiom-uikit` skill.'],
    [/Actor-isolated|Sendable|data race|@MainActor/, 'Concurrency issue — load the `axiom-concurrency` skill.'],
    [/no such column|FOREIGN KEY constraint|migration/, 'Database migration issue — load the `axiom-data` skill.'],
    [/retain cycle|memory leak|deinit.*never called/, 'Memory issue — load the `axiom-performance` skill.'],
    [/error:.*module.*not found|linker command failed/i, 'Build configuration issue — run `/axiom:fix-build`.'],
];
function resultText(result) {
    if (!result || typeof result !== 'object' || Array.isArray(result))
        return '';
    const value = result.value;
    if (typeof value === 'string')
        return value;
    if (value === undefined)
        return '';
    try {
        return JSON.stringify(value);
    }
    catch {
        return '';
    }
}
function appendHint(event, hint) {
    const previous = resultText(event.result);
    const resultType = (event.result &&
        typeof event.result === 'object' &&
        !Array.isArray(event.result) &&
        event.result.type === 'error') ? 'error' : 'text';
    event.result = { type: resultType, value: [previous, hint].filter(Boolean).join('\n\n') };
    if (!event.output || typeof event.output !== 'object' || Array.isArray(event.output))
        return;
    const output = event.output;
    if (!Array.isArray(output.content))
        return;
    event.output = { ...output, content: [...output.content, { type: 'text', text: hint }] };
}
export { registry };
export default Plugin.define({
    id: 'axiom',
    setup: async (ctx) => {
        const registrations = [];
        registrations.push(await ctx.skill.transform((skills) => {
            skills.source({ type: 'directory', path: skillsPath });
        }));
        registrations.push(await ctx.agent.transform((agents) => {
            for (const definition of registry.agents) {
                agents.update(definition.id, (agent) => {
                    agent.name = definition.name;
                    agent.description = definition.description;
                    agent.mode = definition.mode;
                    agent.hidden = definition.hidden;
                    agent.color = definition.color;
                    agent.permissions.push(...definition.permissions);
                    agent.system = `${definition.system.trim()}\n\nAxiom version: ${registry.version}. Bundled CLIs are available through \`axiom_xclog\`, \`axiom_xcsym\`, \`axiom_xcui\`, and \`axiom_xcprof\`.\n`;
                });
            }
        }));
        registrations.push(await ctx.command.transform((commands) => {
            for (const definition of registry.commands) {
                commands.update(definition.name, (command) => {
                    command.description = definition.description;
                    command.template = definition.template;
                });
            }
        }));
        registrations.push(await ctx.tool.transform((tools) => {
            for (const [name, description] of cliTools) {
                tools.add({
                    name: `axiom_${name}`,
                    description,
                    jsonSchema: {
                        type: 'object',
                        properties: {
                            args: {
                                type: 'array',
                                items: { type: 'string' },
                                maxItems: 128,
                                description: `CLI arguments after ${name}, for example ["doctor", "--human"].`,
                            },
                        },
                        required: ['args'],
                        additionalProperties: false,
                    },
                    execute: async (input, toolContext) => {
                        const args = stringArray(input);
                        if (!args)
                            throw new TypeError('args must be an array of strings');
                        const session = await ctx.session.get({ sessionID: toolContext.sessionID });
                        const result = await runCli(name, args, session.data.location.directory);
                        return { structured: result, content: [{ type: 'text', text: cliText(result) }] };
                    },
                });
            }
        }));
        registrations.push(await ctx.tool.hook('execute.after', async (event) => {
            try {
                if (event.tool === 'read') {
                    const filepath = inputPath(event.input);
                    const hint = filepath ? crashHint(filepath) : null;
                    if (hint)
                        appendHint(event, hint);
                    return;
                }
                if (event.tool === 'edit' || event.tool === 'write' || event.tool === 'patch') {
                    const candidates = [...(event.outputPaths ?? []), inputPath(event.input)].filter((value) => typeof value === 'string' && value.endsWith('.swift'));
                    const candidate = candidates[0];
                    if (!candidate)
                        return;
                    const session = await ctx.session.get({ sessionID: event.sessionID });
                    const filepath = path.isAbsolute(candidate)
                        ? candidate
                        : path.resolve(session.data.location.directory, candidate);
                    const warning = swiftWarning(await fs.promises.readFile(filepath, 'utf8'));
                    if (warning)
                        appendHint(event, warning);
                    return;
                }
                if (event.tool === 'shell' || event.tool === 'bash') {
                    const text = resultText(event.result);
                    const hints = shellHints.filter(([pattern]) => pattern.test(text)).map(([, hint]) => hint);
                    if (hints.length)
                        appendHint(event, hints.join('\n'));
                }
            }
            catch {
                // Advisory hooks must never turn a successful tool call into a failure.
            }
        }));
        return async () => {
            for (const registration of registrations.reverse())
                await registration.dispose();
        };
    },
});
//# sourceMappingURL=index.js.map