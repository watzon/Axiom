/**
 * axiom-omp — Axiom's commands and hooks for OMP / Pi.
 *
 * Generated entrypoint. Do not edit axiom-omp/src/index.ts by hand; change
 * scripts/templates/omp-index.ts (or the shared runtime modules under
 * axiom-pi/src) and regenerate via scripts/build-omp.ts.
 *
 * Skills ship with this package (`omp.skills` / `pi.skills`). This extension
 * adds the layers skills alone can't provide:
 *   - the `/axiom-*` commands (trigger the matching skill inline), and
 *   - the SessionStart / UserPromptSubmit / tool hooks (version ground truth,
 *     per-turn skill routing, Swift guardrails, crash-file routing, Bash skill hints).
 *
 * Typed against `@oh-my-pi/pi-coding-agent` so `before_agent_start.systemPrompt`
 * stays array-shaped (OMP v16+).
 */

import type {
  ExtensionAPI,
  BeforeAgentStartEvent,
  ToolCallEvent,
  ToolResultEvent,
} from "@oh-my-pi/pi-coding-agent";
import * as fs from "node:fs";

import { AXIOM_COMMANDS } from "./commands.ts";
import {
  AXIOM_TOOLS,
  buildAxiomContext,
  findOnPath,
  resolveContextDecision,
  type ResolvedTool,
} from "./session.ts";
import { crashFileHint, inputPath, toolResultHint } from "./guardrails.ts";
import { routingContext } from "./prompt-routing.ts";

export default function axiomOmp(pi: ExtensionAPI): void {
  // --- Commands: /axiom-<name> → trigger the matching skill ----------------
  for (const cmd of AXIOM_COMMANDS) {
    pi.registerCommand(cmd.name, {
      description: cmd.description,
      getArgumentCompletions: (prefix) => {
        if (!cmd.completions) return null;
        const matches = cmd.completions.filter((c) => c.startsWith(prefix));
        return matches.length ? matches.map((value) => ({ value, label: value })) : null;
      },
      handler: async (args) => {
        try {
          pi.sendUserMessage(cmd.prompt(args)); // synchronous; queues the prompt
        } catch (err) {
          console.error(`[axiom-omp] /${cmd.name} failed to dispatch:`, err);
        }
      },
    });
  }

  // --- Session hook: version ground truth + tool availability --------------
  // Computed once from the session's initial cwd (the gate + PATH probe are
  // stable for a session) and chained onto the system prompt each turn. OMP
  // rebuilds the BASE prompt parts every turn, so appending is idempotent —
  // it never accumulates. `undefined` = not yet computed.
  let cachedContext: string | null | undefined;

  function axiomContextForSession(cwd: string): string | null {
    if (cachedContext !== undefined) return cachedContext;
    if (!resolveContextDecision(cwd, process.env.AXIOM_SESSION_CONTEXT)) {
      cachedContext = null;
      return null;
    }
    const availableTools: ResolvedTool[] = [];
    for (const t of AXIOM_TOOLS) {
      const resolvedPath = findOnPath(t.name);
      if (resolvedPath) availableTools.push({ ...t, resolvedPath });
    }
    cachedContext = buildAxiomContext({ now: new Date(), availableTools });
    return cachedContext;
  }

  // --- Per-turn prompt routing (Claude UserPromptSubmit) -------------------
  // Session ground truth is cached once; routing is recomputed from the turn's
  // prompt every time. Routing appends even when session context is gated off.
  //
  // OMP's BeforeAgentStartEvent.systemPrompt is string[] — preserve existing
  // parts and append session + routing context as distinct ordered entries.
  pi.on("before_agent_start", (event: BeforeAgentStartEvent, ctx) => {
    const sessionContext = axiomContextForSession(ctx.cwd);
    const routeContext = routingContext(event.prompt);
    if (!sessionContext && !routeContext) return;

    const systemPrompt = Array.isArray(event.systemPrompt)
      ? [...event.systemPrompt]
      : (typeof event.systemPrompt === "string" && event.systemPrompt
        ? [event.systemPrompt]
        : []);
    if (sessionContext) systemPrompt.push(sessionContext);
    if (routeContext) systemPrompt.push(routeContext);
    return { systemPrompt };
  });

  // --- Pre-read hook: route crash-file Reads to xcsym ----------------------
  // Fires before the Read executes (advisory, never blocks) so the agent is
  // told to symbolicate with xcsym before relying on the raw, unsymbolicated file.
  pi.on("tool_call", (event: ToolCallEvent) => {
    if (event.toolName !== "read") return;
    const p = inputPath(event.input);
    const hint = p ? crashFileHint(p) : null;
    if (hint) pi.sendMessage({ customType: "axiom-crash-hint", content: hint, display: true });
  });

  // --- Post-tool hooks: Swift guardrails + Bash skill hints ----------------
  // Advisory only — OMP appends to the tool result; it can't block. Mirrors the
  // Claude Code / Codex guardrails minus format-on-save, which was retired as
  // agentically hazardous (a silent reformat desyncs the file from the model's
  // in-memory view and breaks its follow-up edits).
  pi.on("tool_result", (event: ToolResultEvent) => {
    const hint = toolResultHint(event, (p) => fs.readFileSync(p, "utf8"));
    if (hint) return { content: [...event.content, { type: "text", text: hint }] };
  });
}
