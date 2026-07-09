/**
 * Tests for scripts/codex-exclude.js — the single source of truth for the Codex
 * variant's excluded suites and the fidelity-count math shared by build-codex.ts
 * (the builder) and pre-deploy.ts (the gate). Hermetic: synthetic name lists,
 * never touches real dirs. Run via `node --test scripts/codex-exclude.test.ts`
 * (wired into npm `test:unit`). Regression coverage for axiom-altb.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CODEX_EXCLUDED_SUITES,
  shippedRouterCount,
  expectedCodexSkillCount,
  isEmittableAgent,
} from "./codex-exclude.js";

describe("shippedRouterCount", () => {
  it("ships every source suite by default", () => {
    const routers = [
      "axiom-swiftui",
      "axiom-apple-docs",
      "axiom-shipping",
      "axiom-tools",
      "axiom-data",
    ];
    assert.deepEqual(CODEX_EXCLUDED_SUITES, []);
    assert.equal(shippedRouterCount(routers), routers.length);
  });

  it("ignores stale exclude entries (no matching suite), never subtracting them", () => {
    const routers = ["axiom-swiftui", "axiom-data"];
    assert.equal(shippedRouterCount(routers, ["axiom-nonexistent"]), 2);
  });

  it("ships every router when nothing is excluded", () => {
    const routers = ["axiom-swiftui", "axiom-data", "axiom-concurrency"];
    assert.equal(shippedRouterCount(routers, []), routers.length);
  });
});

describe("expectedCodexSkillCount", () => {
  it("equals routers plus every agent-skill and command-skill", () => {
    const routers = ["axiom-swiftui", "axiom-apple-docs", "axiom-data"];
    const agentCount = 41;
    const commandCount = 15;
    assert.equal(expectedCodexSkillCount(routers, agentCount, commandCount), 3 + agentCount + commandCount);
  });

  it("drops the expected count by exactly one when a shipped router is removed (catches an under-build)", () => {
    const routers = ["axiom-swiftui", "axiom-data", "axiom-concurrency"];
    const full = expectedCodexSkillCount(routers, 41, 15, []);
    const missingOne = expectedCodexSkillCount(routers.slice(1), 41, 15, []);
    assert.equal(full - missingOne, 1);
  });

  it("drops the expected count by one when one more agent is emittable (catches a dropped agent)", () => {
    const routers = ["axiom-swiftui", "axiom-data"];
    assert.equal(expectedCodexSkillCount(routers, 41, 15, []) - expectedCodexSkillCount(routers, 40, 15, []), 1);
  });

  it("drops the expected count by one when a command is omitted", () => {
    const routers = ["axiom-swiftui", "axiom-data"];
    assert.equal(expectedCodexSkillCount(routers, 41, 15) - expectedCodexSkillCount(routers, 41, 14), 1);
  });

  it("matches the real tree shape: 27 routers + 41 agents + 15 commands = 83", () => {
    const SOURCE_ROUTERS = 27;
    const AGENTS = 41;
    const COMMANDS = 15;
    const routers = Array.from({ length: SOURCE_ROUTERS }, (_, i) => `axiom-suite-${i}`);
    const expected = SOURCE_ROUTERS + AGENTS + COMMANDS;
    assert.equal(expectedCodexSkillCount(routers, AGENTS, COMMANDS), expected);
    assert.equal(expected, 83);
  });
});

describe("isEmittableAgent", () => {
  it("accepts frontmatter with both name and description (build-codex emits it)", () => {
    assert.equal(isEmittableAgent({ name: "build-fixer", description: "Use when a build fails" }), true);
  });

  it("rejects a description-less agent (build-codex skips it, so the gate must not count it)", () => {
    assert.equal(isEmittableAgent({ name: "build-fixer" }), false);
  });

  it("rejects a name-less agent", () => {
    assert.equal(isEmittableAgent({ description: "Use when a build fails" }), false);
  });

  it("rejects null and empty frontmatter", () => {
    assert.equal(isEmittableAgent(null), false);
    assert.equal(isEmittableAgent({}), false);
  });
});
