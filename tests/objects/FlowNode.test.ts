import { describe, it, expect, vi, afterEach } from "vitest";

import { IdGen } from "../../src/objects/IdGen.js";
import { FlowCanvasBasic } from "../../src/objects/flow/FlowCanvas.js";

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("IdGen.uuid", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses crypto.randomUUID when available", () => {
    expect(IdGen.uuid()).toMatch(UUID_V4);
  });

  it("falls back to crypto.getRandomValues", () => {
    const real = globalThis.crypto;
    vi.stubGlobal("crypto", {
      getRandomValues: (a: Uint8Array) => real.getRandomValues(a),
    });
    expect(IdGen.uuid()).toMatch(UUID_V4);
  });

  it("falls back to Math.random without crypto", () => {
    vi.stubGlobal("crypto", undefined);
    expect(IdGen.uuid()).toMatch(UUID_V4);
  });
});

describe("FlowNode", () => {
  it("autogenerates a unique uuid id", async () => {
    const canvas = new FlowCanvasBasic();
    const a = await canvas.addNode({ type: "" });
    const b = await canvas.addNode({ type: "" });
    expect(a.id).toMatch(UUID_V4);
    expect(a.id).not.toBe(b.id);
  });

  it("keeps a given id", async () => {
    const canvas = new FlowCanvasBasic();
    const a = await canvas.addNode({ id: "abc", type: "" });
    expect(a.id).toBe("abc");
  });
});
