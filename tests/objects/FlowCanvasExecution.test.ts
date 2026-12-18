import { readFile } from "node:fs/promises";
import { describe, it, expect } from "vitest";

import { FlowCanvasExecution } from "../../src/objects/flow/FlowCanvasExecution.js";

async function loadFlow(name: string): Promise<FlowCanvasExecution> {
  const url = new URL(`../flows/${name}`, import.meta.url);
  const spec = JSON.parse(await readFile(url, "utf8"));
  const canvas = new FlowCanvasExecution();
  // flow001 only uses the default node type (""), registered by FlowCanvas
  await canvas.loadJson(spec);
  return canvas;
}

describe("FlowCanvasExecution flow001", () => {
  it("reaches the second node after two executions", async () => {
    const canvas = await loadFlow("flow001.json");

    // Without saved run state, the run starts from the isStart node
    expect(canvas.currentNodeIds).toEqual([
      { nodeId: "start", executed: false, retryCounter: 0 },
    ]);

    // 1st: runs "start"; the arrow has no condition, so it moves to "second"
    await canvas.execute();
    // 2nd: runs "second"
    await canvas.execute();

    const ids = canvas.currentNodeIds.map((status) => status.nodeId);
    expect(ids).toContain("second");
    expect(ids).not.toContain("start");
    expect(
      canvas.currentNodeIds.find((status) => status.nodeId == "second"),
    ).toEqual({ nodeId: "second", executed: true, retryCounter: 0 });
    expect(canvas.errors).toEqual([]);
  });
});
