import { describe, it, expect } from "vitest";
import { matchPromptRoutes, routingContext } from "./prompt-routing.ts";

describe("matchPromptRoutes", () => {
  it("returns no matches for empty, short, or non-routing prompts", () => {
    expect(matchPromptRoutes("")).toEqual([]);
    expect(matchPromptRoutes("hi")).toEqual([]);
    expect(matchPromptRoutes("please help me think")).toEqual([]);
  });

  it("suppresses pure non-iOS prompts via the negative gate", () => {
    expect(
      matchPromptRoutes("How do I use TypeScript with React for my web app?"),
    ).toEqual([]);
    expect(
      matchPromptRoutes("How do I containerize my Django app with Docker and Kubernetes?"),
    ).toEqual([]);
    // Bare "spm" is not an iOS signal — neuroimaging + Python stays gated.
    expect(
      matchPromptRoutes(
        "My SPM (Statistical Parametric Mapping) analysis in Python is slow " +
          "and the API request to the server keeps failing",
      ),
    ).toEqual([]);
  });

  it("still routes mixed iOS + non-iOS prompts (gate is recall-favoring)", () => {
    expect(
      matchPromptRoutes("My xcodebuild fails because of a Python build phase script"),
    ).toEqual(["axiom-build"]);
    expect(
      matchPromptRoutes(
        "My Xcode app's schema migration crashes with 'no such column' — the backend is in Django",
      ),
    ).toEqual(["axiom-data"]);
    expect(
      matchPromptRoutes(
        "My Swift Package fails to resolve in Xcode after I added a Python build step",
      ),
    ).toEqual(["axiom-build"]);
  });

  it("matches a single router in priority order", () => {
    expect(
      matchPromptRoutes("My Xcode build is failing with linker errors"),
    ).toEqual(["axiom-build"]);
    expect(
      matchPromptRoutes("My SwiftUI @State view won't update"),
    ).toEqual(["axiom-swiftui"]);
  });

  it("preserves multi-match order and caps at three", () => {
    expect(
      matchPromptRoutes(
        "My SwiftUI @State view won't update and SwiftData @Model migration " +
          "crashes with actor-isolated errors",
      ),
    ).toEqual(["axiom-swiftui", "axiom-data", "axiom-concurrency"]);

    // Four positive signals → first three by rule order only.
    expect(
      matchPromptRoutes(
        "SwiftUI @State memory leak Instruments profiler SwiftData @Model actor-isolated",
      ),
    ).toEqual(["axiom-swiftui", "axiom-data", "axiom-concurrency"]);
  });

  it("suppresses duplicate route appends for multi-rule skills", () => {
    // Primary SwiftUI rule + preview-construction rule both fire; only one entry.
    expect(
      matchPromptRoutes("My SwiftUI @State view won't update and #Preview is slow"),
    ).toEqual(["axiom-swiftui"]);
  });
});

describe("routingContext", () => {
  it("returns null when nothing matched", () => {
    expect(routingContext("How do I use TypeScript with React?")).toBeNull();
    expect(routingContext("")).toBeNull();
  });

  it("uses the exact single-match wording from the Claude hook", () => {
    expect(routingContext("My Xcode build is failing with linker errors")).toBe(
      "Axiom: This prompt matches `axiom-build`. Invoke it before responding.",
    );
  });

  it("uses the exact multi-match wording from the Claude hook", () => {
    expect(
      routingContext(
        "My SwiftUI @State view won't update and SwiftData @Model migration " +
          "crashes with actor-isolated errors",
      ),
    ).toBe(
      "Axiom: This prompt matches: `axiom-swiftui`, `axiom-data`, `axiom-concurrency`. " +
        "Invoke the most relevant one(s) before responding.",
    );
  });
});
