import { readFile } from "node:fs/promises";
import { describe, it, expect, vi, afterEach } from "vitest";

import {
  FlowCanvasExecution,
  type FlowNodeStatus,
} from "../../src/objects/flow/FlowCanvasExecution.js";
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

function nodeStatus(
  nodeId: string,
  executed: boolean,
  retryCounter: number,
  nextExecution = 0,
): FlowNodeStatus {
  return { nodeId, executed, retryCounter, nextExecution };
}

// Sends its "value" input. The first `failures` calls fail, as a network
// error would.
class FunNotify extends FunctionExecutor {
  sent: any[] = [];
  private calls = 0;
  private failures: number;

  constructor(failures: number) {
    super();
    this.failures = failures;
  }

  async internalExecute(data: any): Promise<any> {
    this.calls++;
    if (this.calls <= this.failures) {
      throw new Error("network down");
    }
    this.sent.push(data.value);
    return {};
  }

  getFunctionSpec(): FunctionType {
    return {
      name: "notify",
      inputs: [{ name: "value", source: { type: "CONS", constant: null, variable: "" } }],
      outputs: [],
    };
  }
}

// "loop" increments the counter, then notifies it (instead of copying it to
// lastCounter)
function withNotify(spec: any) {
  nodeSpec(spec, "loop").executions[1] = {
    name: "notify",
    inputs: [{ name: "value", source: { type: "VAR", variable: "counter", constant: null } }],
    outputs: [],
  };
}

// "loop" also emits the event "tick" with the counter, after copying it
function withTick(spec: any, name: any = "tick") {
  nodeSpec(spec, "loop").executions.push({
    name: "emit",
    inputs: [
      { name: "name", source: { type: "CONS", variable: "", constant: name } },
      { name: "data", source: { type: "VAR", variable: "counter", constant: null } },
    ],
    outputs: [],
  });
}

// Runs the steps flow002 needs to reach "done" and run it
async function runFlow002(canvas: FlowCanvasExecution) {
  for (let i = 0; i < 4; i++) {
    await canvas.execute();
  }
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
      nodeStatus("start", false, 0),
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
    ).toEqual(nodeStatus("second", true, 0));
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
      nodeStatus("loop", false, 0),
    ]);

    // Steps 1 and 2: the counter is below 3, so the self-arrow activates
    // "loop" again. lastCounter equals counter because the functions of a
    // node run in order.
    for (const counter of [1, 2]) {
      await canvas.execute();
      expect(canvas.model).toEqual({ counter, lastCounter: counter });
      expect(canvas.currentNodeIds).toEqual([
        nodeStatus("loop", false, 0),
      ]);
    }

    // Step 3: the counter reaches 3, so the flow jumps to "done"
    await canvas.execute();
    expect(canvas.model).toEqual({ counter: 3, lastCounter: 3 });
    expect(canvas.currentNodeIds).toEqual([
      nodeStatus("done", false, 0),
    ]);

    // Step 4: "done" runs and stays, as it has no outgoing arrows
    await canvas.execute();
    const finalModel = { counter: 3, lastCounter: 3, finished: true };
    const finalStatuses = [nodeStatus("done", true, 0)];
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
      nodeStatus("done", true, 0),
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
      nodeStatus("done", false, 0),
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
          nodeStatus("loop", false, i),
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

// A retry continues from the function that failed, so the functions that
// already succeeded don't run twice
describe("FlowCanvasExecution flow002 retries", () => {
  it("continues a failed try from the function that failed", async () => {
    const canvas = await loadFlow("flow002.json", withNotify);
    const notify = new FunNotify(1);
    canvas.registerFunctionExecutor(notify);

    // Step 1: increment succeeds, notify fails; the next try starts at notify
    await canvas.execute();
    expect(canvas.model).toEqual({ counter: 1 });
    expect(notify.sent).toEqual([]);
    expect(canvas.currentNodeIds).toEqual([nodeStatus("loop", false, 1, 1)]);
    expect(canvas.errors.map((error) => error.errorMessage)).toEqual(["network down"]);

    // Step 2: only notify runs, with the counter still at 1. The node
    // finishes and the self-arrow activates it again from its first function.
    await canvas.execute();
    expect(canvas.model).toEqual({ counter: 1 });
    expect(notify.sent).toEqual([1]);
    expect(canvas.currentNodeIds).toEqual([nodeStatus("loop", false, 0, 0)]);

    // Steps 3 and 4: the loop goes on normally and leaves at 3
    await canvas.execute();
    await canvas.execute();
    expect(canvas.model).toEqual({ counter: 3 });
    expect(notify.sent).toEqual([1, 2, 3]);
    expect(canvas.currentNodeIds).toEqual([nodeStatus("done", false, 0)]);

    // Step 5: "done" runs
    await canvas.execute();
    expect(canvas.model).toEqual({ counter: 3, finished: true });
    expect(canvas.currentNodeIds).toEqual([nodeStatus("done", true, 0)]);
    expect(canvas.errors).toHaveLength(1);
  });

  it("does not run again the functions that succeeded, even when the node dies", async () => {
    const canvas = await loadFlow("flow002.json", withNotify);
    const notify = new FunNotify(Infinity);
    canvas.registerFunctionExecutor(notify);
    const tries = FlowCanvasExecution.MAX_TRIES;

    for (let i = 1; i <= tries; i++) {
      await canvas.execute();
      expect(canvas.currentNodeIds).toEqual([nodeStatus("loop", false, i, 1)]);
    }
    expect(canvas.isDead(canvas.currentNodeIds[0]!)).toBe(true);
    // Incremented once, by the first try
    expect(canvas.model).toEqual({ counter: 1 });
    expect(notify.sent).toEqual([]);
  });

  it("keeps the progress of a failed try when saved and loaded", async () => {
    const canvas = await loadFlow("flow002.json", withNotify);
    canvas.registerFunctionExecutor(new FunNotify(1));
    await canvas.execute();

    // Through JSON text, as it would be stored
    const saved = JSON.parse(JSON.stringify(canvas.getJson()));
    expect(saved.currentNodeIds).toEqual([nodeStatus("loop", false, 1, 1)]);

    const restored = new FlowCanvasExecution();
    const notify = new FunNotify(0);
    restored.registerFunctionExecutor(notify);
    await restored.loadJson(saved);
    expect(restored.currentNodeIds).toEqual([nodeStatus("loop", false, 1, 1)]);

    // Continues at notify: the counter is not incremented again
    await restored.execute();
    expect(restored.model).toEqual({ counter: 1 });
    expect(notify.sent).toEqual([1]);
    expect(restored.currentNodeIds).toEqual([nodeStatus("loop", false, 0, 0)]);
  });

  it("starts a node from its first function when an arrow activates it again", async () => {
    // "kick" already ran and its arrow, with no condition, points to "loop",
    // which died at notify
    const canvas = await loadFlow("flow002.json", (spec) => {
      withNotify(spec);
      spec.nodes.push({ id: "kick", type: "" });
      spec.arrows.push({
        id: "kick-loop",
        originNodeId: "kick",
        originAnchor: "right",
        destinationNodeId: "loop",
        destinationAnchor: "left",
      });
      spec.currentNodeIds = [
        nodeStatus("loop", false, FlowCanvasExecution.MAX_TRIES, 1),
        nodeStatus("kick", true, 0),
      ];
    });
    const notify = new FunNotify(0);
    canvas.registerFunctionExecutor(notify);

    // Step 1: the dead "loop" is skipped; the arrow from "kick" revives it
    await canvas.execute();
    expect(canvas.currentNodeIds).toEqual([nodeStatus("loop", false, 0, 0)]);
    expect(canvas.model).toEqual({ counter: 0 });

    // Step 2: "loop" runs from increment, not from notify
    await canvas.execute();
    expect(canvas.model).toEqual({ counter: 1 });
    expect(notify.sent).toEqual([1]);
  });

  it("loads a saved status without nextExecution as 0", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => {
      spec.currentNodeIds = [{ nodeId: "loop", executed: false, retryCounter: 2 }];
    });
    expect(canvas.currentNodeIds).toEqual([nodeStatus("loop", false, 2, 0)]);
  });

  it.each([
    ["negative", -1],
    ["not an integer", 0.5],
    ["a string", "1"],
    ["null", null],
    // "loop" has 2 functions, so 2 is the highest valid value
    ["past the end of the executions", 3],
  ])("rejects a saved nextExecution that is %s", async (_label, nextExecution) => {
    await expect(
      loadFlow("flow002.json", (spec) => {
        spec.currentNodeIds = [
          { nodeId: "loop", executed: false, retryCounter: 0, nextExecution },
        ];
      }),
    ).rejects.toThrow("Invalid status for node loop");
  });
});

// The "emit" function of a node notifies the listeners subscribed to the
// canvas
describe("FlowCanvasExecution flow002 events", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("notifies a listener each time the loop emits", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => withTick(spec));
    const ticks: any[] = [];
    canvas.subscribe("tick", (data, name) => ticks.push([name, data]));

    await runFlow002(canvas);
    expect(ticks).toEqual([
      ["tick", 1],
      ["tick", 2],
      ["tick", 3],
    ]);
    expect(canvas.model).toEqual({ counter: 3, lastCounter: 3, finished: true });
    expect(canvas.errors).toEqual([]);
  });

  it("only notifies the listeners of the emitted name", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => withTick(spec));
    const other = vi.fn();
    canvas.subscribe("other", other);
    await runFlow002(canvas);
    expect(other).not.toHaveBeenCalled();
  });

  it("stops notifying a listener once it unsubscribes", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => withTick(spec));
    const ticks: any[] = [];
    const listener = (data: any) => {
      ticks.push(data);
    };
    const unsubscribe = canvas.subscribe("tick", listener);

    await canvas.execute();
    unsubscribe();
    await runFlow002(canvas);
    expect(ticks).toEqual([1]);

    // Already unsubscribed
    expect(canvas.unsubscribe("tick", listener)).toBe(false);
  });

  it("unsubscribes by name and listener", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => withTick(spec));
    const listener = vi.fn();
    canvas.subscribe("tick", listener);
    expect(canvas.unsubscribe("other", listener)).toBe(false);
    expect(canvas.unsubscribe("tick", listener)).toBe(true);
    await runFlow002(canvas);
    expect(listener).not.toHaveBeenCalled();
  });

  it("notifies a listener subscribed twice to a name only once", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => withTick(spec));
    const listener = vi.fn();
    canvas.subscribe("tick", listener);
    canvas.subscribe("tick", listener);
    await canvas.execute();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("gives each listener its own copy of the data", () => {
    const canvas = new FlowCanvasExecution();
    const received: any[] = [];
    canvas.subscribe("saved", (data) => {
      data.list.push(2);
    });
    canvas.subscribe("saved", (data) => {
      received.push(data);
    });

    const original = { list: [1] };
    canvas.emit("saved", original);
    // The first listener changed neither the emitted data nor the copy of
    // the next listener
    expect(original).toEqual({ list: [1] });
    expect(received).toEqual([{ list: [1] }]);
  });

  it("keeps notifying the others when a listener throws, without failing the node", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => withTick(spec));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const ticks: any[] = [];
    canvas.subscribe("tick", () => {
      throw new Error("listener bug");
    });
    canvas.subscribe("tick", (data) => {
      ticks.push(data);
    });

    await runFlow002(canvas);
    // Each tick delivered once: the node didn't fail, so it didn't retry
    expect(ticks).toEqual([1, 2, 3]);
    expect(canvas.errors).toEqual([]);
    expect(canvas.currentNodeIds).toEqual([nodeStatus("done", true, 0)]);
    expect(log).toHaveBeenCalledTimes(3);
    expect(log.mock.calls[0]![0]).toBe("Listener of event tick failed");
  });

  it("logs the rejection of an async listener", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => withTick(spec));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    canvas.subscribe("tick", async () => {
      throw new Error("async listener bug");
    });

    await canvas.execute();
    // The rejection is handled after the step
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(log).toHaveBeenCalledTimes(1);
    expect(canvas.errors).toEqual([]);
  });

  it("notifies every listener even when one unsubscribes another while notified", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => withTick(spec));
    const calls: string[] = [];
    const second = () => {
      calls.push("second");
    };
    canvas.subscribe("tick", () => {
      calls.push("first");
      canvas.unsubscribe("tick", second);
    });
    canvas.subscribe("tick", second);

    await canvas.execute();
    expect(calls).toEqual(["first", "second"]);
    // From the next event on, "second" is no longer subscribed
    await canvas.execute();
    expect(calls).toEqual(["first", "second", "first"]);
  });

  it("fails the node when the event name is missing", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => withTick(spec, null));
    const listener = vi.fn();
    canvas.subscribe("tick", listener);

    await canvas.execute();
    expect(listener).not.toHaveBeenCalled();
    expect(canvas.errors.map((error) => error.errorMessage)).toEqual([
      "emit needs a non-empty name, got null",
    ]);
    // The retry continues at emit: increment and assign already ran
    expect(canvas.currentNodeIds).toEqual([nodeStatus("loop", false, 1, 2)]);
    expect(canvas.model).toEqual({ counter: 1, lastCounter: 1 });
  });
});
