import { readFile } from "node:fs/promises";
import { describe, it, expect } from "vitest";

import { FlowCanvasExecution } from "../../src/objects/flow/FlowCanvasExecution.js";
import {
  FunctionExecutor,
  type FunctionType,
} from "../../src/objects/variables/functions/FunctionType.js";
import { FunIncrement } from "../../src/objects/variables/functions/miscelaneous/FunIncrement.js";

async function readFlow(name: string): Promise<any> {
  const url = new URL(`../flows/${name}`, import.meta.url);
  return JSON.parse(await readFile(url, "utf8"));
}

// edit can change the spec before it is loaded
async function loadFlow(
  name: string,
  edit?: (spec: any) => void,
): Promise<FlowCanvasExecution> {
  const spec = await readFlow(name);
  edit?.(spec);
  const canvas = new FlowCanvasExecution();
  // The flows only use the default node type (""), registered by FlowCanvas
  await canvas.loadJson(spec);
  return canvas;
}

function nodeSpec(spec: any, id: string): any {
  return spec.nodes.find((node: any) => node.id == id);
}

// Always fails
class FunFail extends FunctionExecutor {
  async internalExecute(): Promise<any> {
    throw new Error("boom");
  }
  getFunctionSpec(): FunctionType {
    return { name: "fail", inputs: [], outputs: [] };
  }
}

// FunIncrement that only answers after a timer, as a function doing I/O would
class FunSlowIncrement extends FunIncrement {
  override async internalExecute(data: any): Promise<any> {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return super.internalExecute(data);
  }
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

// "loop" increments the counter and copies it to lastCounter. Its self-arrow
// (counter < 3) runs it again; its arrow to "done" (counter >= 3) leaves the
// loop. "done" sets finished = true and has no outgoing arrows.
describe("FlowCanvasExecution flow002 counter loop", () => {
  it("loops until the counter reaches 3, then moves to the done node", async () => {
    const canvas = await loadFlow("flow002.json");
    expect(canvas.model).toEqual({ counter: 0 });
    expect(canvas.currentNodeIds).toEqual([
      { nodeId: "loop", executed: false, retryCounter: 0 },
    ]);

    // Steps 1 and 2: the counter is below 3, so the self-arrow activates
    // "loop" again. lastCounter equals counter because the functions of a
    // node run in order.
    for (const counter of [1, 2]) {
      await canvas.execute();
      expect(canvas.model).toEqual({ counter, lastCounter: counter });
      expect(canvas.currentNodeIds).toEqual([
        { nodeId: "loop", executed: false, retryCounter: 0 },
      ]);
    }

    // Step 3: the counter reaches 3, so the flow jumps to "done"
    await canvas.execute();
    expect(canvas.model).toEqual({ counter: 3, lastCounter: 3 });
    expect(canvas.currentNodeIds).toEqual([
      { nodeId: "done", executed: false, retryCounter: 0 },
    ]);

    // Step 4: "done" runs and stays, as it has no outgoing arrows
    await canvas.execute();
    const finalModel = { counter: 3, lastCounter: 3, finished: true };
    const finalStatuses = [{ nodeId: "done", executed: true, retryCounter: 0 }];
    expect(canvas.model).toEqual(finalModel);
    expect(canvas.currentNodeIds).toEqual(finalStatuses);

    // Later steps change nothing
    await canvas.execute();
    expect(canvas.model).toEqual(finalModel);
    expect(canvas.currentNodeIds).toEqual(finalStatuses);
    expect(canvas.errors).toEqual([]);
  });

  it("keeps the functions of the nodes when saved and loaded mid-run", async () => {
    const spec = await readFlow("flow002.json");
    const canvas = await loadFlow("flow002.json");
    await canvas.execute();

    // Through JSON text, as it would be stored
    const saved = JSON.parse(JSON.stringify(canvas.getJson()));
    for (const id of ["loop", "done"]) {
      expect(nodeSpec(saved, id).executions).toEqual(nodeSpec(spec, id).executions);
    }
    expect(saved.model).toEqual({ counter: 1, lastCounter: 1 });

    // The restored canvas finishes the loop from where it was saved
    const restored = new FlowCanvasExecution();
    await restored.loadJson(saved);
    for (let i = 0; i < 3; i++) {
      await restored.execute();
    }
    expect(restored.model).toEqual({ counter: 3, lastCounter: 3, finished: true });
    expect(restored.currentNodeIds).toEqual([
      { nodeId: "done", executed: true, retryCounter: 0 },
    ]);
    expect(restored.errors).toEqual([]);
  });

  it("evaluates the arrows after an async function has written its output", async () => {
    const canvas = await loadFlow("flow002.json");
    // Replaces the built-in "increment"
    canvas.registerFunctionExecutor(new FunSlowIncrement());

    // Same steps as with the built-in: 3 to leave the loop, 1 to run "done"
    for (let i = 0; i < 3; i++) {
      await canvas.execute();
    }
    expect(canvas.model).toEqual({ counter: 3, lastCounter: 3 });
    expect(canvas.currentNodeIds).toEqual([
      { nodeId: "done", executed: false, retryCounter: 0 },
    ]);
    await canvas.execute();
    expect(canvas.model.finished).toBe(true);
  });

  it.each([
    ["missing", "No executor with name missing"],
    // Inherited Object keys are not executors
    ["toString", "No executor with name toString"],
    ["fail", "boom"],
  ])(
    "records a failed try when %s runs, until the node is dead",
    async (name, errorMessage) => {
      const canvas = await loadFlow("flow002.json", (spec) => {
        nodeSpec(spec, "loop").executions = [{ name, inputs: [], outputs: [] }];
      });
      canvas.registerFunctionExecutor(new FunFail());
      const tries = FlowCanvasExecution.MAX_TRIES;

      for (let i = 1; i <= tries; i++) {
        await canvas.execute();
        // A failed node neither finishes nor follows its arrows
        expect(canvas.currentNodeIds).toEqual([
          { nodeId: "loop", executed: false, retryCounter: i },
        ]);
      }
      expect(canvas.isDead(canvas.currentNodeIds[0]!)).toBe(true);

      // A dead node is not run again
      await canvas.execute();
      expect(canvas.errors.map((error) => [error.nodeId, error.errorMessage])).toEqual(
        Array.from({ length: tries }, () => ["loop", errorMessage]),
      );
      expect(canvas.model).toEqual({ counter: 0 });
    },
  );
});
