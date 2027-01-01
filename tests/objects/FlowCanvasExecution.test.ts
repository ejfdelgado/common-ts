import { readFile } from "node:fs/promises";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";

import { FlowCanvasExecution } from "../../src/objects/flow/FlowCanvasExecution.js";
import {
  FunctionExecutor,
  type FunctionType,
} from "../../src/objects/variables/functions/FunctionType.js";
import type {
  FlowEngineEventName,
  FlowNodeStatus,
  FlowRunState,
  SimpleStateRunner,
  StateRunEvents,
} from "../../src/objects/flow/types.js";
import { FunIncrement } from "../../src/objects/variables/functions/miscelaneous/FunIncrement.js";

// Date.now() of the tests: it only moves when a test moves it, so retry
// delays don't depend on the real time
let now = 0;
beforeEach(() => {
  now = Date.UTC(2026, 0, 1);
  vi.spyOn(Date, "now").mockImplementation(() => now);
});
afterEach(() => {
  vi.restoreAllMocks();
});

// Moves the clock past any retry delay, then runs a step
async function retryStep(canvas: FlowCanvasExecution) {
  now += FlowCanvasExecution.RETRY_MAX_DELAY;
  await canvas.execute();
}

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
  retryAt = 0,
): FlowNodeStatus {
  return { nodeId, executed, retryCounter, nextExecution, retryAt };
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

// Conditions that are true once the millis pass since their first evaluation
function sleeping(millis: number) {
  const input = { name: "in", source: { type: "CONS", variable: "", constant: millis } };
  return {
    kind: "LEAF",
    a: {
      type: "FUN",
      variable: "",
      constant: null,
      func: { name: "sleep", inputs: [input], outputs: [] },
    },
    type: "==",
    b: { type: "CONS", variable: "", constant: true },
  };
}

// Another start node, that runs in the same step as "loop". It has no arrows, so
// removeNode() removes it right away: a listener called when "loop" starts can
// remove it before it runs.
function withAlone(spec: any) {
  spec.nodes.push({ id: "alone", type: "", isStart: true, isEnd: true });
}

// Runs the steps flow002 needs to reach "done" and run it
async function runFlow002(canvas: FlowCanvasExecution) {
  for (let i = 0; i < 4; i++) {
    await canvas.execute();
  }
}

const ENGINE_EVENTS: FlowEngineEventName[] = [
  "nodeStarted",
  "nodeFinished",
  "nodeFailed",
  "arrowTaken",
  "flowFinished",
  "stepFinished",
];

// Records every engine event as [name, data]
function recordEngine(canvas: FlowCanvasExecution): [string, any][] {
  const log: [string, any][] = [];
  for (const name of ENGINE_EVENTS) {
    canvas.subscribeEngine(name, (data, eventName) => {
      log.push([eventName, data]);
    });
  }
  return log;
}

// Runs the given number of steps, each one past any retry delay, and returns
// the engine events of each one
async function engineSteps(
  canvas: FlowCanvasExecution,
  count: number,
): Promise<[string, any][][]> {
  const log = recordEngine(canvas);
  const steps: [string, any][][] = [];
  for (let i = 0; i < count; i++) {
    const start = log.length;
    await retryStep(canvas);
    steps.push(log.slice(start));
  }
  return steps;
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
        await retryStep(canvas);
        // A failed node neither finishes nor follows its arrows. It waits
        // before its next try, unless it died.
        const retryAt = i < tries ? now + canvas.retryDelay(i) : 0;
        expect(canvas.currentNodeIds).toEqual([
          nodeStatus("loop", false, i, 0, retryAt),
        ]);
      }
      expect(canvas.isDead(canvas.currentNodeIds[0]!)).toBe(true);

      // A dead node is not run again
      await retryStep(canvas);
      expect(canvas.errors.map((error) => [error.nodeId, error.errorMessage])).toEqual(
        Array.from({ length: tries }, () => ["loop", errorMessage]),
      );
      // The node died: its error is in the model, for onError arrows
      expect(canvas.model).toEqual({
        counter: 0,
        lastError: { nodeId: "loop", errorMessage, timestamp: expect.any(Number) },
      });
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
    expect(canvas.currentNodeIds).toEqual([
      nodeStatus("loop", false, 1, 1, now + canvas.retryDelay(1)),
    ]);
    expect(canvas.errors.map((error) => error.errorMessage)).toEqual(["network down"]);

    // Step 2, after the retry delay: only notify runs, with the counter still
    // at 1. The node finishes and the self-arrow activates it again from its
    // first function.
    await retryStep(canvas);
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
      await retryStep(canvas);
      const retryAt = i < tries ? now + canvas.retryDelay(i) : 0;
      expect(canvas.currentNodeIds).toEqual([nodeStatus("loop", false, i, 1, retryAt)]);
    }
    expect(canvas.isDead(canvas.currentNodeIds[0]!)).toBe(true);
    // Incremented once, by the first try
    expect(canvas.model).toEqual({
      counter: 1,
      lastError: { nodeId: "loop", errorMessage: "network down", timestamp: now },
    });
    expect(notify.sent).toEqual([]);
  });

  it("keeps the progress of a failed try when saved and loaded", async () => {
    const canvas = await loadFlow("flow002.json", withNotify);
    canvas.registerFunctionExecutor(new FunNotify(1));
    await canvas.execute();

    // Through JSON text, as it would be stored, with the time of the next try
    const failed = nodeStatus("loop", false, 1, 1, now + canvas.retryDelay(1));
    const saved = JSON.parse(JSON.stringify(canvas.getJson()));
    expect(saved.currentNodeIds).toEqual([failed]);

    const restored = new FlowCanvasExecution();
    const notify = new FunNotify(0);
    restored.registerFunctionExecutor(notify);
    await restored.loadJson(saved);
    expect(restored.currentNodeIds).toEqual([failed]);

    // Continues at notify: the counter is not incremented again
    await retryStep(restored);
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

// The app edits the functions of a node that already ran some of them.
// nextExecution is a position, so it would point to another function.
describe("FlowCanvasExecution edited functions", () => {
  const mark = (tag: string): FunctionType => ({
    name: "mark",
    inputs: [{ name: "tag", source: { type: "CONS", variable: "", constant: tag } }],
    outputs: [],
  });

  // Keeps the tag of each call. If its memory has the one of another call, as
  // "tag<-other". It fails while its tag is `failing`.
  class FunMark extends FunctionExecutor {
    calls: string[] = [];
    failing = "";
    // Called while the function runs
    during: (tag: string) => void = () => {};

    async internalExecute(
      { tag }: any,
      runner: SimpleStateRunner,
      _executionId: number,
      functionId: string,
    ): Promise<any> {
      const last = runner.readFunctionContextPath(functionId, "tag");
      runner.writeFunctionContextPath(functionId, "tag", tag);
      this.calls.push(last === undefined ? tag : `${tag}<-${last}`);
      this.during(tag);
      if (tag == this.failing) {
        throw new Error(`${tag} failed`);
      }
      return {};
    }

    getFunctionSpec(): FunctionType {
      return mark("");
    }

    // The calls since the last time
    take(): string {
      return this.calls.splice(0).join(" ");
    }
  }

  // A node with the functions A, B and C
  async function loadMarks(failing = "") {
    const fun = new FunMark();
    fun.failing = failing;
    const canvas = new FlowCanvasExecution();
    canvas.registerFunctionExecutor(fun);
    const executions = ["A", "B", "C"].map(mark);
    await canvas.loadJson({
      id: "marks",
      nodes: [{ id: "n", type: "", isStart: true, isEnd: true, executions }],
      arrows: [],
    });
    return { canvas, fun, executions: canvas.getNode("n")!.executions };
  }

  const WAYS: Record<string, (canvas: FlowCanvasExecution) => any> = {
    "on the next try": () => {},
    "once loaded with loadJson()": (canvas) =>
      canvas.loadJson(JSON.parse(JSON.stringify(canvas.getJson()))),
    "once loaded with loadModelAndState()": (canvas) =>
      canvas.loadModelAndState(canvas.serializeModelAndState()),
  };

  describe.each(Object.keys(WAYS))("%s", (way) => {
    it.each<[string, (list: FunctionType[]) => any, string]>([
      ["the first one is removed", (list) => list.shift(), "B C"],
      ["another one is inserted first", (list) => list.unshift(mark("X")), "X A B C"],
      ["one that ran is changed", (list) => (list[1] = mark("X")), "A X C"],
      ["an input of one that ran is changed", (list) => (list[0]!.inputs[0]!.source.constant = "X"), "X B C"],
      ["the last two are removed", (list) => list.splice(1), "A"],
      ["all are removed", (list) => list.splice(0), ""],
    ])("starts the node again if %s", async (_label, edit, calls) => {
      const { canvas, fun, executions } = await loadMarks("C");
      await canvas.execute();
      expect(fun.take()).toBe("A B C");
      fun.failing = "";
      edit(executions);

      await WAYS[way]!(canvas);
      await retryStep(canvas);
      // None has the memory of another one
      expect(fun.take()).toBe(calls);
      // It keeps its failed try
      expect(canvas.currentNodeIds).toEqual([nodeStatus("n", true, 1)]);
      expect(canvas.getRunState()).toBe("finished");
      expect(canvas.model).toEqual({});
    });

    it.each<[string, (list: FunctionType[]) => any, RegExp]>([
      ["nothing is edited", () => {}, /^C(<-C)?$/],
      ["the functions are replaced by equal ones", (list) => list.splice(0, 2, mark("A"), mark("B")), /^C(<-C)?$/],
      ["the one that failed is changed", (list) => (list[2] = mark("X")), /^X/],
      ["the one that failed is removed", (list) => list.pop(), /^$/],
      ["another one is added at the end", (list) => list.push(mark("X")), /^C(<-C)? X$/],
    ])("continues from the function that failed if %s", async (_label, edit, calls) => {
      const { canvas, fun, executions } = await loadMarks("C");
      await canvas.execute();
      fun.take();
      fun.failing = "";
      edit(executions);

      await WAYS[way]!(canvas);
      await retryStep(canvas);
      expect(fun.take()).toMatch(calls);
      expect(canvas.currentNodeIds).toEqual([nodeStatus("n", true, 1)]);
    });
  });

  it.each(Object.keys(WAYS))("keeps a dead node dead when its functions are removed, %s", async (way) => {
    const { canvas, fun, executions } = await loadMarks("C");
    for (let i = 0; i < FlowCanvasExecution.MAX_TRIES; i++) {
      await retryStep(canvas);
    }
    fun.take();
    executions.splice(0);
    await WAYS[way]!(canvas);
    await retryStep(canvas);
    expect(canvas.isDead(canvas.currentNodeIds[0]!)).toBe(true);
    expect(canvas.getRunState()).toBe("stuck");
    expect(fun.take()).toBe("");
  });

  it("starts the node again if a nodeStarted listener edits it", async () => {
    const { canvas, fun, executions } = await loadMarks("C");
    await canvas.execute();
    fun.take();
    fun.failing = "";
    canvas.subscribeEngine("nodeStarted", () => executions.shift());
    await retryStep(canvas);
    expect(fun.take()).toBe("B C");
  });

  it("goes on with the functions it began with if it is edited while it runs", async () => {
    const { canvas, fun, executions } = await loadMarks();
    fun.during = (tag) => tag == "A" && executions.shift();
    await canvas.execute();
    expect(fun.take()).toBe("A B C");
    expect(canvas.currentNodeIds).toEqual([nodeStatus("n", true, 0)]);
  });

  it("starts again after a try that failed while it was edited", async () => {
    const { canvas, fun, executions } = await loadMarks("C");
    fun.during = (tag) => tag == "A" && executions.shift();
    await canvas.execute();
    expect(fun.take()).toBe("A B C");
    fun.failing = "";
    await retryStep(canvas);
    expect(fun.take()).toBe("B C");
  });

  it.each(["B", "C"])("can be saved by %s after an edit, without changing the try that runs", async (saver) => {
    const { canvas, fun, executions } = await loadMarks();
    let json: any;
    let run = "";
    fun.during = (tag) => {
      if (tag == saver) {
        executions.shift();
        json = canvas.getJson();
        run = canvas.serializeModelAndState();
      }
    };
    await canvas.execute();
    expect(fun.take()).toBe("A B C");
    expect(canvas.currentNodeIds).toEqual([nodeStatus("n", true, 0)]);

    fun.during = () => {};
    expect(JSON.parse(run).executionIds).toEqual([]);
    canvas.loadModelAndState(run);
    await canvas.execute();
    expect(fun.take()).toBe("B C");
    await canvas.loadJson(json);
    await canvas.execute();
    expect(fun.take()).toBe("B C");
  });

  it("trusts a status written by the app", async () => {
    const { canvas, fun } = await loadMarks();
    canvas.currentNodeIds = [nodeStatus("n", false, 0, 2)];
    await canvas.execute();
    expect(fun.take()).toBe("C");
  });
});

// The "emit" function of a node notifies the listeners subscribed to the
// canvas
describe("FlowCanvasExecution flow002 events", () => {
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
    // "name" is a required input of emit
    expect(canvas.errors.map((error) => error.errorMessage)).toEqual([
      "emit needs a value for its input name",
    ]);
    // The retry continues at emit: increment and assign already ran
    expect(canvas.currentNodeIds).toEqual([
      nodeStatus("loop", false, 1, 2, now + canvas.retryDelay(1)),
    ]);
    expect(canvas.model).toEqual({ counter: 1, lastCounter: 1 });
  });
});

// The engine reports what happens in each step on its own topic, apart from
// the events the flow emits
describe("FlowCanvasExecution engine events", () => {
  it("reports each step of the counter loop", async () => {
    const canvas = await loadFlow("flow002.json");
    const steps = await engineSteps(canvas, 5);

    expect(steps.map((step) => step.map(([name]) => name))).toEqual([
      ["nodeStarted", "nodeFinished", "arrowTaken", "stepFinished"],
      ["nodeStarted", "nodeFinished", "arrowTaken", "stepFinished"],
      ["nodeStarted", "nodeFinished", "arrowTaken", "stepFinished"],
      // "done" is an end node: the run finishes when it runs
      ["nodeStarted", "nodeFinished", "flowFinished", "stepFinished"],
      // Nothing left to run, and flowFinished is not repeated
      ["stepFinished"],
    ]);

    // Step 1: "loop" runs and its self-arrow activates it again
    expect(steps[0]).toEqual([
      ["nodeStarted", { nodeId: "loop", retryCounter: 0, nextExecution: 0 }],
      ["nodeFinished", { nodeId: "loop" }],
      [
        "arrowTaken",
        { arrowId: "loop-loop", kind: "onSuccess", originNodeId: "loop", destinationNodeId: "loop" },
      ],
      [
        "stepFinished",
        { time: expect.any(Number), runState: "running", currentNodeIds: [nodeStatus("loop", false, 0)] },
      ],
    ]);
    // Step 3: the counter reaches 3 and the flow leaves the loop
    expect(steps[2]![2]).toEqual([
      "arrowTaken",
      { arrowId: "loop-done", kind: "onSuccess", originNodeId: "loop", destinationNodeId: "done" },
    ]);
    // Step 4: "done" runs
    expect(steps[3]!.slice(2)).toEqual([
      ["flowFinished", { time: expect.any(Number), endNodeIds: ["done"] }],
      [
        "stepFinished",
        { time: expect.any(Number), runState: "finished", currentNodeIds: [nodeStatus("done", true, 0)] },
      ],
    ]);
  });

  it("reports each failed try and the one that kills the node", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => {
      nodeSpec(spec, "loop").executions = [{ name: "fail", inputs: [], outputs: [] }];
    });
    canvas.registerFunctionExecutor(new FunFail());
    const tries = FlowCanvasExecution.MAX_TRIES;
    const start = now;
    const steps = await engineSteps(canvas, tries);

    // engineSteps runs step i at start + i * RETRY_MAX_DELAY
    const stepTime = (i: number) => start + i * FlowCanvasExecution.RETRY_MAX_DELAY;
    const events = steps.flat();
    expect(events.filter(([name]) => name == "nodeFailed").map(([, data]) => data)).toEqual(
      Array.from({ length: tries }, (_, i) => ({
        nodeId: "loop",
        errorMessage: "boom",
        retryCounter: i + 1,
        nextExecution: 0,
        retryAt: i + 1 == tries ? 0 : stepTime(i + 1) + canvas.retryDelay(i + 1),
        dead: i + 1 == tries,
      })),
    );
    expect(events.some(([name]) => name == "nodeFinished" || name == "arrowTaken")).toBe(false);
    expect(
      events.filter(([name]) => name == "stepFinished").map(([, data]) => data.runState),
    ).toEqual([...Array(tries - 1).fill("running"), "stuck"]);
  });

  it("keeps engine events and flow events apart", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => withTick(spec));
    const engineLog = recordEngine(canvas);
    // Flow listeners with engine event names
    const flowListener = vi.fn();
    canvas.subscribe("nodeStarted", flowListener);
    canvas.subscribe("stepFinished", flowListener);
    const ticks = vi.fn();
    canvas.subscribe("tick", ticks);

    await runFlow002(canvas);
    expect(flowListener).not.toHaveBeenCalled();
    expect(ticks).toHaveBeenCalledTimes(3);
    expect(engineLog.map(([name]) => name)).not.toContain("tick");

    // A flow event named like an engine event doesn't reach the engine topic
    const count = engineLog.length;
    canvas.emit("stepFinished", {});
    expect(engineLog).toHaveLength(count);
    expect(flowListener).toHaveBeenCalledTimes(1);
  });

  it("stops notifying an engine listener once it unsubscribes", async () => {
    const canvas = await loadFlow("flow002.json");
    const listener = vi.fn();
    const unsubscribe = canvas.subscribeEngine("stepFinished", listener);

    await canvas.execute();
    unsubscribe();
    await canvas.execute();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(canvas.unsubscribeEngine("stepFinished", listener)).toBe(false);
  });

  it("doesn't let a throwing engine listener fail a node or stop the run", async () => {
    const canvas = await loadFlow("flow002.json");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    canvas.subscribeEngine("nodeFinished", () => {
      throw new Error("listener bug");
    });

    await runFlow002(canvas);
    expect(canvas.errors).toEqual([]);
    expect(canvas.getRunState()).toBe("finished");
    expect(canvas.model).toEqual({ counter: 3, lastCounter: 3, finished: true });
    // "loop" finished 3 times and "done" once
    expect(log).toHaveBeenCalledTimes(4);
    expect(log.mock.calls[0]![0]).toBe("Listener of engine event nodeFinished failed");
  });

  it("gives listeners a copy of the statuses", async () => {
    const canvas = await loadFlow("flow002.json");
    canvas.subscribeEngine("stepFinished", (data) => {
      data.currentNodeIds.length = 0;
    });
    await canvas.execute();
    expect(canvas.currentNodeIds).toEqual([nodeStatus("loop", false, 0)]);
  });

  it("skips a step started from a listener while the step runs", async () => {
    const canvas = await loadFlow("flow002.json");
    let nested: Promise<void> | undefined;
    canvas.subscribeEngine("stepFinished", () => {
      nested ??= canvas.execute();
    });
    await canvas.execute();
    await nested;
    expect(canvas.model.counter).toBe(1);
  });

  it("skips a node removed by a listener before it runs, and waits for the others", async () => {
    const canvas = await loadFlow("flow002.json", withAlone);
    canvas.registerFunctionExecutor(new FunSlowIncrement());
    const started: string[] = [];
    canvas.subscribeEngine("nodeStarted", ({ nodeId }) => {
      started.push(nodeId);
      void canvas.removeNode("alone");
    });
    const finished = vi.fn();
    canvas.subscribeEngine("stepFinished", finished);

    await canvas.execute();
    // The slow function of "loop" ended before the step did
    expect(canvas.model).toEqual({ counter: 1, lastCounter: 1 });
    expect(finished).toHaveBeenCalledTimes(1);
    await canvas.execute();
    expect(canvas.model.counter).toBe(2);
    expect(canvas.currentNodeIds).toEqual([nodeStatus("loop", false, 0)]);
    expect(started).toEqual(["loop", "loop"]);
    expect(canvas.errors).toEqual([]);
  });
});

// getRunState() tells where the run is from the active nodes. In flow002,
// "done" is an end node.
describe("FlowCanvasExecution run state", () => {
  it("follows the counter loop until it finishes", async () => {
    const canvas = await loadFlow("flow002.json");
    const states = [canvas.getRunState()];
    for (let i = 0; i < 5; i++) {
      await canvas.execute();
      states.push(canvas.getRunState());
    }
    expect(states).toEqual(["running", "running", "running", "running", "finished", "finished"]);
  });

  const dead = FlowCanvasExecution.MAX_TRIES;
  it.each<{ label: string; statuses: FlowNodeStatus[]; state: FlowRunState }>([
    { label: "no active node", statuses: [], state: "idle" },
    { label: "a pending node", statuses: [nodeStatus("loop", false, 0)], state: "running" },
    {
      label: "a pending node next to a dead one",
      statuses: [nodeStatus("loop", false, dead, 1), nodeStatus("done", false, 0)],
      state: "running",
    },
    {
      label: "a node that ran and has outgoing arrows",
      statuses: [nodeStatus("loop", true, 0)],
      state: "waiting",
    },
    {
      label: "a waiting node next to a reached end",
      statuses: [nodeStatus("loop", true, 0), nodeStatus("done", true, 0)],
      state: "waiting",
    },
    { label: "a dead node", statuses: [nodeStatus("loop", false, dead, 1)], state: "stuck" },
    {
      label: "a dead node next to a reached end",
      statuses: [nodeStatus("loop", false, dead, 1), nodeStatus("done", true, 0)],
      state: "stuck",
    },
    { label: "only reached ends", statuses: [nodeStatus("done", true, 0)], state: "finished" },
  ])("is $state with $label", async ({ statuses, state }) => {
    const canvas = await loadFlow("flow002.json", (spec) => {
      spec.currentNodeIds = statuses;
    });
    expect(canvas.getRunState()).toBe(state);
  });

  it("is stuck at a node without outgoing arrows, unless it is an end node", async () => {
    // In flow001, "second" has no outgoing arrows and is not an end node
    const canvas = await loadFlow("flow001.json");
    await canvas.execute();
    await canvas.execute();
    expect(canvas.getRunState()).toBe("stuck");

    const ended = await loadFlow("flow001.json", (spec) => {
      nodeSpec(spec, "second").isEnd = true;
    });
    await ended.execute();
    await ended.execute();
    expect(ended.getRunState()).toBe("finished");
  });

  it("waits until a change of the model makes an arrow true", async () => {
    // Without its self-arrow, "loop" runs once and waits for counter >= 3
    const canvas = await loadFlow("flow002.json", (spec) => {
      spec.arrows = spec.arrows.filter((arrow: any) => arrow.id != "loop-loop");
    });
    await canvas.execute();
    expect(canvas.getRunState()).toBe("waiting");
    await canvas.execute();
    expect(canvas.getRunState()).toBe("waiting");
    expect(canvas.model.counter).toBe(1);

    canvas.model.counter = 3;
    await canvas.execute();
    expect(canvas.getRunState()).toBe("running");
    await canvas.execute();
    expect(canvas.getRunState()).toBe("finished");
  });

  it("ignores the outgoing arrows of an end node", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => {
      spec.arrows.push({
        id: "done-loop",
        originNodeId: "done",
        originAnchor: "bottom",
        destinationNodeId: "loop",
        destinationAnchor: "bottom",
      });
    });
    await runFlow002(canvas);
    await canvas.execute();
    expect(canvas.getRunState()).toBe("finished");
    expect(canvas.currentNodeIds).toEqual([nodeStatus("done", true, 0)]);
    expect(canvas.model.counter).toBe(3);
  });

  it("doesn't emit flowFinished for a run loaded already finished", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => {
      spec.currentNodeIds = [nodeStatus("done", true, 0)];
    });
    const finished = vi.fn();
    canvas.subscribeEngine("flowFinished", finished);
    await canvas.execute();
    expect(canvas.getRunState()).toBe("finished");
    expect(finished).not.toHaveBeenCalled();
  });

  it.each([
    { removed: ["alone"], left: [nodeStatus("loop", false, 0)], state: "running" },
    // It doesn't begin again from the start nodes
    { removed: ["alone", "loop"], left: [], state: "idle" },
  ])("can be loaded if it was saved after removing $removed", async ({ removed, left, state }) => {
    const canvas = await loadFlow("flow002.json", withAlone);
    for (const id of removed) {
      await canvas.removeNode(id);
    }
    const saved = canvas.getJson();
    expect(saved.currentNodeIds).toEqual(left);
    const restored = new FlowCanvasExecution();
    await restored.loadJson(saved);
    expect(restored.currentNodeIds).toEqual(left);
    expect(restored.getRunState()).toBe(state);
  });

  it("keeps isEnd when saved and loaded", async () => {
    const canvas = await loadFlow("flow002.json");
    const saved = JSON.parse(JSON.stringify(canvas.getJson()));
    expect(nodeSpec(saved, "done").isEnd).toBe(true);
    expect(nodeSpec(saved, "loop").isEnd).toBe(false);

    const restored = new FlowCanvasExecution();
    await restored.loadJson(saved);
    expect(restored.getNode("done")!.isEnd).toBe(true);
    expect(restored.getNode("loop")!.isEnd).toBe(false);
  });
});

// The id each arrow is evaluated with
describe("FlowCanvasExecution arrow evaluation ids", () => {
  // The ids given to each arrow, in order
  function recordIds(canvas: FlowCanvasExecution): Record<string, number[]> {
    const ids: Record<string, number[]> = {};
    const original = (canvas as any).isArrowTrue.bind(canvas);
    vi.spyOn(canvas as any, "isArrowTrue").mockImplementation(
      (arrow: any, id: any) => {
        (ids[arrow.id] ??= []).push(id);
        return original(arrow, id);
      },
    );
    return ids;
  }

  // Without its self-arrow, "loop" runs once and waits for counter >= 3
  function onlyDone(spec: any) {
    spec.arrows = spec.arrows.filter((arrow: any) => arrow.id == "loop-done");
  }

  it("keeps the id while the arrow is false, until it is true", async () => {
    const canvas = await loadFlow("flow002.json", onlyDone);
    const ids = recordIds(canvas);
    await canvas.execute();
    await canvas.execute();
    canvas.model.counter = 3;
    await canvas.execute();
    expect(canvas.getRunState()).toBe("running");

    const done = ids["loop-done"]!;
    expect(done).toHaveLength(3);
    expect(new Set(done).size).toBe(1);

    await canvas.reset();
    await canvas.execute();
    expect(done).toHaveLength(4);
    expect(done[3]).not.toBe(done[2]);
  });

  it("changes the ids of all the arrows of a node activated again", async () => {
    const canvas = await loadFlow("flow002.json");
    const ids = recordIds(canvas);
    while (canvas.getRunState() != "finished") {
      await canvas.execute();
    }
    // The self-arrow activates "loop" again twice. The arrow to "done" was
    // false both times, and still gets a new id.
    expect(ids["loop-done"]).toHaveLength(3);
    expect(new Set(ids["loop-done"]).size).toBe(3);
    expect(ids["loop-loop"]).toHaveLength(3);
    expect(new Set(ids["loop-loop"]).size).toBe(3);
  });

  it("changes the id of an arrow left false by the previous run", async () => {
    const canvas = await loadFlow("flow002.json", onlyDone);
    const ids = recordIds(canvas);
    await canvas.execute();
    await canvas.reset();
    canvas.model.counter = 0;
    await canvas.execute();
    expect(canvas.getRunState()).toBe("waiting");

    // stop() leaves no active node, so start() begins a new run
    await canvas.stop();
    canvas.model.counter = 0;
    await canvas.start({ millisSleepBetweenExecutions: 0 });
    await vi.waitFor(() =>
      expect(ids["loop-done"]!.length).toBeGreaterThanOrEqual(3),
    );
    await canvas.stop();
    expect(new Set(ids["loop-done"]!.slice(0, 3)).size).toBe(3);
  });

  it("changes the id of a true arrow that is not taken, as the run began again", async () => {
    const canvas = await loadFlow("flow002.json");
    const ids: number[] = [];
    vi.spyOn(canvas as any, "isArrowTrue").mockImplementation(
      async (arrow: any, id: any) => {
        if (arrow.id == "loop-done") {
          ids.push(id);
          return true;
        }
        // Evaluated before the other one: the first time it begins a new run
        if (ids.length == 0) {
          void canvas.reset();
        }
        return false;
      },
    );
    await canvas.execute();
    expect(canvas.currentNodeIds).toEqual([nodeStatus("loop", false, 0)]);
    await canvas.execute();
    expect(canvas.currentNodeIds).toEqual([nodeStatus("done", false, 0)]);
    expect(ids).toHaveLength(2);
    expect(ids[1]).not.toBe(ids[0]);
  });

  it("keeps the id through a pause", async () => {
    const canvas = await loadFlow("flow002.json", onlyDone);
    const ids = recordIds(canvas);
    await canvas.start({ millisSleepBetweenExecutions: 0 });
    await vi.waitFor(() => expect(ids["loop-done"]).toBeDefined());
    await canvas.pause();
    const before = ids["loop-done"]!.length;
    await canvas.start({ millisSleepBetweenExecutions: 0 });
    await vi.waitFor(() =>
      expect(ids["loop-done"]!.length).toBeGreaterThan(before),
    );
    await canvas.stop();
    expect(new Set(ids["loop-done"]).size).toBe(1);
  });

  it("never gives two arrows the same id", async () => {
    const canvas = await loadFlow("flow002.json");
    const ids = recordIds(canvas);
    while (canvas.getRunState() != "finished") {
      await canvas.execute();
    }
    const perArrow = Object.values(ids).map((list) => [...new Set(list)]);
    const all = perArrow.flat();
    expect(perArrow.length).toBeGreaterThan(1);
    expect(all.every((id) => typeof id == "number")).toBe(true);
    expect(new Set(all).size).toBe(all.length);
  });

  it("keeps the id when the conditions can't be evaluated", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => {
      const fun = { name: "missing", inputs: [], outputs: [] };
      spec.arrows = spec.arrows.filter((arrow: any) => arrow.id == "loop-done");
      spec.arrows[0].conditions = {
        kind: "LEAF",
        a: { type: "FUN", constant: null, variable: "", func: fun },
        type: "==",
        b: { type: "CONS", constant: true, variable: "" },
      };
    });
    const failed = vi.fn();
    canvas.subscribeEngine("arrowFailed", failed);
    const ids = recordIds(canvas);
    await canvas.execute();
    await canvas.execute();
    expect(failed).toHaveBeenCalledTimes(2);
    expect(failed.mock.calls[0]![0].errorMessage).toContain("missing");
    expect(ids["loop-done"]).toHaveLength(2);
    expect(new Set(ids["loop-done"]).size).toBe(1);
  });
});

// The id each node is run with
describe("FlowCanvasExecution node execution ids", () => {
  // The ids given to each node, in order, one per try
  function recordIds(canvas: FlowCanvasExecution): Record<string, number[]> {
    const ids: Record<string, number[]> = {};
    const original = (canvas as any).executeNode.bind(canvas);
    vi.spyOn(canvas as any, "executeNode").mockImplementation(
      (node: any, status: any, executionId: any) => {
        (ids[node.id] ??= []).push(executionId);
        return original(node, status, executionId);
      },
    );
    return ids;
  }

  it("keeps the id while the node fails, and changes it once it ran", async () => {
    const canvas = await loadFlow("flow002.json", withNotify);
    canvas.registerFunctionExecutor(new FunNotify(2));
    const ids = recordIds(canvas);
    while (canvas.getRunState() != "finished") {
      await retryStep(canvas);
    }
    // "loop" fails twice before its first success, and then runs twice more
    const loop = ids["loop"]!;
    expect(loop).toHaveLength(5);
    expect(new Set(loop.slice(0, 3)).size).toBe(1);
    expect(new Set(loop.slice(2)).size).toBe(3);
  });

  it("changes the id of a dead node that is activated again", async () => {
    const canvas = await loadFlow("flow002.json", withNotify);
    const tries = FlowCanvasExecution.MAX_TRIES;
    canvas.registerFunctionExecutor(new FunNotify(Infinity));
    const ids = recordIds(canvas);
    for (let i = 0; i < tries; i++) {
      await retryStep(canvas);
    }
    expect(canvas.getRunState()).toBe("stuck");
    await canvas.reset();
    await canvas.execute();

    const loop = ids["loop"]!;
    expect(loop).toHaveLength(tries + 1);
    expect(new Set(loop.slice(0, tries)).size).toBe(1);
    expect(loop[tries]).not.toBe(loop[0]);
  });

  it("never gives the same id to two nodes, nor to a node and an arrow", async () => {
    const canvas = await loadFlow("flow002.json");
    const ids = recordIds(canvas);
    const arrowIds = new Set<number>();
    const original = (canvas as any).isArrowTrue.bind(canvas);
    vi.spyOn(canvas as any, "isArrowTrue").mockImplementation(
      (arrow: any, id: any) => {
        arrowIds.add(id);
        return original(arrow, id);
      },
    );
    while (canvas.getRunState() != "finished") {
      await canvas.execute();
    }
    // Every node succeeds on its first try, so no id repeats
    const nodeIds = Object.values(ids).flat();
    expect(Object.keys(ids).sort()).toEqual(["done", "loop"]);
    expect(nodeIds.every((id) => typeof id == "number")).toBe(true);
    expect(new Set(nodeIds).size).toBe(nodeIds.length);
    expect(arrowIds.size).toBeGreaterThan(0);
    expect(nodeIds.filter((id) => arrowIds.has(id))).toEqual([]);
  });
});

// What the functions remember between calls. It is in the model, under "internal"
describe("FlowCanvasExecution function contexts", () => {
  type Body = (runner: SimpleStateRunner, executionId: number, functionId: string) => any;

  // A sleep only counts the time that the flow plays. The timers never fire, so
  // the loop runs no step: the tests run each one, with execute().
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const OPTIONS = { millisSleepBetweenExecutions: 100 };

  // flow002, playing
  async function playFlow(edit: (spec: any) => void) {
    const canvas = await loadFlow("flow002.json", edit);
    await canvas.start(OPTIONS);
    return canvas;
  }

  // The function "custom" does what each test needs, and returns it as "out"
  class FunCustom extends FunctionExecutor {
    private body: Body;

    constructor(body: Body) {
      super();
      this.body = body;
    }

    async internalExecute(
      _data: any,
      runner: SimpleStateRunner,
      executionId: number,
      functionId: string,
    ): Promise<any> {
      return { out: await this.body(runner, executionId, functionId) };
    }

    getFunctionSpec(): FunctionType {
      return custom("");
    }
  }

  // Runs "custom" and writes what it returns in a variable
  function custom(variable: string): FunctionType {
    return {
      name: "custom",
      inputs: [],
      outputs: [{ name: "out", source: { type: "VAR", variable, constant: null } }],
    };
  }

  const counterIs = (type: string, value: number) => ({
    kind: "LEAF",
    a: { type: "VAR", variable: "counter", constant: null },
    type,
    b: { type: "CONS", variable: "", constant: value },
  });
  const all = (...list: any[]) => ({ kind: "GROUP", list });

  // Without its self-arrow, "loop" runs once and waits for these conditions
  const waitsFor = (conditions: any) => (spec: any) => {
    spec.arrows = spec.arrows.filter((arrow: any) => arrow.id == "loop-done");
    spec.arrows[0].conditions = conditions;
  };

  // Runs a step after the given millis, and returns the state it leaves:
  // "running" once the arrow is taken
  async function stepAfter(millis: number, canvas: FlowCanvasExecution) {
    now += millis;
    await canvas.execute();
    return canvas.getRunState();
  }

  it("takes an arrow with a sleep once its millis have passed", async () => {
    const canvas = await playFlow(waitsFor(sleeping(1000)));
    expect(await stepAfter(50, canvas)).toBe("waiting");
    expect(await stepAfter(999, canvas)).toBe("waiting");
    expect(await stepAfter(1, canvas)).toBe("running");
  });

  it("doesn't count the time that the flow is paused as time of a sleep", async () => {
    const canvas = await playFlow(waitsFor(sleeping(1000)));
    await stepAfter(50, canvas);
    expect(await stepAfter(400, canvas)).toBe("waiting");
    await canvas.pause();
    now += 60_000;
    await canvas.start(OPTIONS);
    expect(await stepAfter(599, canvas)).toBe("waiting");
    expect(await stepAfter(1, canvas)).toBe("running");
  });

  it("sleeps again each time the node is activated", async () => {
    const canvas = await playFlow((spec) => {
      spec.arrows[0].conditions = all(counterIs("<", 3), sleeping(1000));
    });
    const begin = now;
    const starts: any[] = [];
    canvas.subscribeEngine("nodeStarted", ({ nodeId }) => starts.push([nodeId, now - begin]));
    for (let i = 0; i < 30; i++) {
      await canvas.execute();
      now += 100;
    }
    // The node runs in the step that follows the one its arrow is taken in
    expect(starts).toEqual([
      ["loop", 0],
      ["loop", 1100],
      ["loop", 2200],
      ["done", 2300],
    ]);
  });

  it("doesn't sleep again while the other conditions of the arrow are false", async () => {
    const conditions = all(sleeping(1000), counterIs(">=", 3));
    const canvas = await playFlow(waitsFor(conditions));
    await stepAfter(0, canvas);
    expect(await stepAfter(1000, canvas)).toBe("waiting");
    canvas.model.counter = 3;
    expect(await stepAfter(1, canvas)).toBe("running");
  });

  it("gives each function of an arrow its own memory", async () => {
    // The second one begins when the first one ends, as it isn't evaluated before
    const conditions = all(sleeping(1000), sleeping(500));
    const canvas = await playFlow(waitsFor(conditions));
    await stepAfter(0, canvas);
    expect(await stepAfter(1000, canvas)).toBe("waiting");
    expect(await stepAfter(499, canvas)).toBe("waiting");
    expect(await stepAfter(1, canvas)).toBe("running");
  });

  it("remembers between the tries of a node, until it succeeds", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => {
      nodeSpec(spec, "loop").executions[1] = custom("tries");
    });
    canvas.registerFunctionExecutor(
      new FunCustom((runner, _executionId, functionId) => {
        const tries = (runner.readFunctionContextPath(functionId, "tries") ?? 0) + 1;
        runner.writeFunctionContextPath(functionId, "tries", tries);
        if (tries < 3) {
          throw new Error(`try ${tries}`);
        }
        return tries;
      }),
    );
    // "loop" runs three times, and each one needs three tries
    for (let i = 0; i < 10; i++) {
      await retryStep(canvas);
    }
    const failed = ["try 1", "try 2"];
    expect(canvas.errors.map((error) => error.errorMessage)).toEqual([
      ...failed,
      ...failed,
      ...failed,
    ]);
    expect(canvas.getRunState()).toBe("finished");
    expect(canvas.model).toEqual({ counter: 3, tries: 3, finished: true });
  });

  it("shares the execution context between the functions of a node", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => {
      nodeSpec(spec, "loop").executions = [custom("first"), custom("second")];
    });
    // Each one returns the id that the previous one left
    canvas.registerFunctionExecutor(
      new FunCustom((runner, executionId, functionId) => {
        const previous = runner.readExecutionContextPath(executionId, "last");
        runner.writeExecutionContextPath(executionId, "last", functionId);
        return previous ?? "none";
      }),
    );
    await canvas.execute();
    expect(canvas.model).toEqual({ counter: 0, first: "none", second: "1.0" });
  });

  it("removes the memory of an arrow once it is taken", async () => {
    const canvas = await playFlow(waitsFor(sleeping(1000)));
    await stepAfter(50, canvas);
    expect(Object.values(canvas.model.internal)).toEqual([{ startedAt: 50 }]);
    await stepAfter(1000, canvas);
    expect(canvas.model).toEqual({ counter: 1, lastCounter: 1 });
  });

  it("removes the memory of an arrow when another one is taken", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => {
      spec.arrows[1].conditions = sleeping(1000);
    });
    const written = vi.spyOn(canvas, "writeFunctionContextPath");
    await canvas.execute();
    expect(written).toHaveBeenCalledTimes(1);
    expect(canvas.model).toEqual({ counter: 1, lastCounter: 1 });
  });

  it("removes the memory on stop()", async () => {
    const canvas = await loadFlow("flow002.json", waitsFor(sleeping(1000)));
    await canvas.execute();
    expect(canvas.model).toHaveProperty("internal");
    await canvas.stop();
    expect(canvas.model).toEqual({ counter: 1, lastCounter: 1 });
  });

  it("has removed the memory of the end node when flowFinished is emitted", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => {
      nodeSpec(spec, "done").executions = [custom("finished")];
    });
    canvas.registerFunctionExecutor(
      new FunCustom((runner, executionId, functionId) => {
        runner.writeExecutionContextPath(executionId, "a", 1);
        runner.writeFunctionContextPath(functionId, "a", 1);
        return Object.keys(canvas.model.internal).length;
      }),
    );
    const models: any[] = [];
    canvas.subscribeEngine("flowFinished", () => {
      models.push(structuredClone(canvas.model));
    });
    await runFlow002(canvas);
    expect(models).toEqual([{ counter: 3, lastCounter: 3, finished: 2 }]);
  });

  it("begins without memory in a loaded flow, whose ids begin again", async () => {
    const canvas = await playFlow((spec) => {
      waitsFor(sleeping(1000))(spec);
      // "loop" already ran, so its arrow gets the first id in both canvases
      spec.currentNodeIds = [{ nodeId: "loop", executed: true, retryCounter: 0 }];
    });
    await stepAfter(50, canvas);
    expect(canvas.model.internal).toEqual({ fun1_a: { startedAt: 50 } });

    const restored = new FlowCanvasExecution();
    await restored.loadJson(canvas.getJson());
    expect(restored.model).toEqual({ counter: 0 });
    await restored.start(OPTIONS);
    expect(await stepAfter(1000, restored)).toBe("waiting");
    expect(restored.model.internal).toEqual({ fun1_a: { startedAt: 1000 } });
    expect(await stepAfter(1000, restored)).toBe("running");
  });

  // Unlike getJson() and loadJson(), they keep the ids, and so the memory
  describe("serializeModelAndState() and loadModelAndState()", () => {
    // A canvas with flow002, where "custom" does what body does
    async function withCustom(body: Body, edit: (spec: any) => void) {
      const canvas = await loadFlow("flow002.json", edit);
      canvas.registerFunctionExecutor(new FunCustom(body));
      return canvas;
    }

    it("writes the model, where the run is and its ids", async () => {
      const canvas = await playFlow((spec) => {
        spec.arrows[0].conditions = sleeping(5000);
        spec.arrows[1].conditions = sleeping(1000);
      });
      await stepAfter(50, canvas);
      const model = { counter: 1, lastCounter: 1 };
      const memory = { startedAt: 50 };
      expect(JSON.parse(canvas.serializeModelAndState())).toEqual({
        model: { ...model, internal: { fun2_a: memory, fun3_a: memory } },
        state: "PLAYING",
        millisFromStart: 50,
        time: now,
        currentNodeIds: [nodeStatus("loop", true, 0)],
        errors: [],
        executionIds: [
          { arrowId: "loop-loop", executionId: 2, functionIds: ["2.a"] },
          { arrowId: "loop-done", executionId: 3, functionIds: ["3.a"] },
        ],
        lastExecutionId: 3,
      });

      // "done" gets its id when it runs, and the arrows left behind are over
      await stepAfter(1000, canvas);
      expect(JSON.parse(canvas.serializeModelAndState())).toEqual({
        model,
        state: "PLAYING",
        millisFromStart: 1050,
        time: now,
        currentNodeIds: [nodeStatus("done", false, 0)],
        errors: [],
        executionIds: [],
        lastExecutionId: 3,
      });
    });

    it("goes on with a sleep in another canvas, with the time it had left", async () => {
      const edit = waitsFor(sleeping(1000));
      const canvas = await playFlow(edit);
      await stepAfter(50, canvas);
      now += 600;
      await canvas.pause();
      const saved = canvas.serializeModelAndState();

      // The time it is saved doesn't count
      now += 60_000;
      const other = await loadFlow("flow002.json", edit);
      other.loadModelAndState(saved);
      expect(other.serializeModelAndState()).toBe(saved);
      await other.start(OPTIONS);
      expect(await stepAfter(399, other)).toBe("waiting");
      expect(await stepAfter(1, other)).toBe("running");
      // The first one is not affected
      expect(canvas.serializeModelAndState()).toBe(saved);
    });

    it("goes on with the tries of a node that fails", async () => {
      const edit = (spec: any) => {
        nodeSpec(spec, "loop").executions[1] = custom("tries");
      };
      const body: Body = (runner, _executionId, functionId) => {
        const tries = (runner.readFunctionContextPath(functionId, "tries") ?? 0) + 1;
        runner.writeFunctionContextPath(functionId, "tries", tries);
        if (tries < 3) {
          throw new Error(`try ${tries}`);
        }
        return tries;
      };
      const canvas = await withCustom(body, edit);
      await canvas.execute();
      const saved = canvas.serializeModelAndState();
      expect(JSON.parse(saved)).toMatchObject({
        currentNodeIds: [nodeStatus("loop", false, 1, 1, now + 1000)],
        executionIds: [{ nodeId: "loop", executionId: 1, functionIds: ["1.0", "1.1"] }],
      });

      const other = await withCustom(body, edit);
      other.loadModelAndState(saved);
      // It still waits for its retry
      await other.execute();
      expect(other.serializeModelAndState()).toBe(saved);
      await retryStep(other);
      await retryStep(other);
      expect(other.model).toEqual({ counter: 1, tries: 3 });
      expect(other.errors.map((error) => error.errorMessage)).toEqual(["try 1", "try 2"]);
    });

    it("never gives again an id used before", async () => {
      const ids: number[] = [];
      const body: Body = (_runner, executionId) => ids.push(executionId);
      const edit = (spec: any) => {
        nodeSpec(spec, "loop").executions.push(custom("calls"));
      };
      const canvas = await withCustom(body, edit);
      await canvas.execute();
      // The self-arrow has activated "loop" again, and it has no id yet
      const saved = canvas.serializeModelAndState();
      expect(JSON.parse(saved)).toMatchObject({ executionIds: [], lastExecutionId: 3 });

      const other = await withCustom(body, edit);
      other.loadModelAndState(saved);
      await other.execute();
      expect(ids).toEqual([1, 4]);

      // Nor the ones used after it was saved, when a canvas goes back to it
      await canvas.execute();
      expect(ids).toEqual([1, 4, 4]);
      canvas.loadModelAndState(saved);
      await canvas.execute();
      expect(ids).toEqual([1, 4, 4, 7]);
    });

    it("lets a function of a node save the run, and calls it again once loaded", async () => {
      const saves: string[] = [];
      const body: Body = (runner, executionId) => {
        const calls = (runner.readExecutionContextPath(executionId, "calls") ?? 0) + 1;
        runner.writeExecutionContextPath(executionId, "calls", calls);
        saves.push(runner.serializeModelAndState());
        return calls;
      };
      const edit = (spec: any) => {
        nodeSpec(spec, "loop").executions[1] = custom("calls");
      };
      const canvas = await withCustom(body, edit);
      await canvas.execute();
      expect(canvas.model).toEqual({ counter: 1, calls: 1 });

      // It remembers its first call, and the counter is not incremented again
      const other = await withCustom(body, edit);
      other.loadModelAndState(saves[0]!);
      await other.execute();
      expect(other.model).toEqual({ counter: 1, calls: 2 });
    });

    it("runs each function once, whatever the moment of the step it is saved at", async () => {
      // Runs next to "loop", and saves the run each time other functions can run
      const saves: string[] = [];
      const body: Body = async (runner) => {
        for (let i = 0; i < 30; i++) {
          saves.push(runner.serializeModelAndState());
          await null;
        }
      };
      const edit = (spec: any) => {
        const executions = [custom("")];
        spec.nodes.push({ id: "saver", type: "", isStart: true, isEnd: true, executions });
      };
      const canvas = await withCustom(body, edit);
      await canvas.execute();
      const after = canvas.serializeModelAndState();
      expect(JSON.parse(saves[0]!).model).toEqual({ counter: 0 });
      expect(JSON.parse(saves[saves.length - 1]!).model).toEqual({ counter: 1, lastCounter: 1 });

      for (const saved of saves) {
        const other = await withCustom(() => null, edit);
        other.loadModelAndState(saved);
        await other.execute();
        expect(other.serializeModelAndState()).toBe(after);
      }
    });

    it("doesn't sleep again if it is saved in the step where the sleep ends", async () => {
      // The other arrow saves the run once the one that sleeps is evaluated
      const saves: string[] = [];
      const body: Body = async (runner) => {
        await new Promise((resolve) => setImmediate(resolve));
        saves.push(runner.serializeModelAndState());
        return false;
      };
      const edit = (spec: any) => {
        spec.arrows[0].conditions = {
          kind: "LEAF",
          a: { type: "FUN", variable: "", constant: null, func: custom("") },
          type: "==",
          b: { type: "CONS", variable: "", constant: true },
        };
        spec.arrows[1].conditions = sleeping(1000);
      };
      const canvas = await withCustom(body, edit);
      await canvas.start(OPTIONS);
      await stepAfter(50, canvas);
      await stepAfter(1000, canvas);
      expect(canvas.currentNodeIds).toEqual([nodeStatus("done", false, 0)]);

      const other = await withCustom(body, edit);
      other.loadModelAndState(saves[1]!);
      expect(other.currentNodeIds).toEqual([nodeStatus("loop", true, 0)]);
      await other.start(OPTIONS);
      await other.execute();
      expect(other.currentNodeIds).toEqual([nodeStatus("done", false, 0)]);
    });

    it("forgets the functions that had ended, but not the data of the app", async () => {
      const saves: string[] = [];
      const canvas = await withCustom(
        (runner, executionId) => runner.writeExecutionContextPath(executionId, "a", 1),
        (spec) => {
          nodeSpec(spec, "loop").executions[1] = custom("");
          spec.model.internal = { mine: 1 };
        },
      );
      canvas.subscribeEngine("nodeFinished", () => {
        saves.push(canvas.serializeModelAndState());
      });
      await canvas.execute();
      expect(JSON.parse(saves[0]!).model.internal).toEqual({ mine: 1, exec1: { a: 1 } });
      canvas.loadModelAndState(saves[0]!);
      expect(canvas.model).toEqual({ counter: 1, internal: { mine: 1 } });
    });

    it("begins without memory an arrow that replaces the saved one", async () => {
      const edit = waitsFor(sleeping(1000));
      const canvas = await playFlow(edit);
      await stepAfter(50, canvas);
      const saved = canvas.serializeModelAndState();

      const other = await loadFlow("flow002.json", (spec) => {
        edit(spec);
        spec.arrows[0].id = "new";
      });
      other.loadModelAndState(saved);
      expect(other.model).toEqual({ counter: 1, lastCounter: 1 });
      await other.start(OPTIONS);
      expect(await stepAfter(1000, other)).toBe("waiting");
      expect(other.model.internal).toEqual({ fun3_a: { startedAt: 1050 } });
      expect(await stepAfter(1000, other)).toBe("running");
    });

    it("doesn't save the status of a removed node, so it can be loaded", async () => {
      const canvas = await loadFlow("flow002.json", withAlone);
      await canvas.removeNode("alone");
      const saved = canvas.serializeModelAndState();
      canvas.loadModelAndState(saved);
      expect(canvas.currentNodeIds).toEqual([nodeStatus("loop", false, 0)]);
    });

    it("always has a model", () => {
      const canvas = new FlowCanvasExecution();
      canvas.model = undefined;
      const saved = canvas.serializeModelAndState();
      expect(JSON.parse(saved).model).toEqual({});
      canvas.loadModelAndState(saved);
      expect(canvas.model).toEqual({});
    });

    const NOT_SAVED = "Not a run saved with serializeModelAndState()";
    it.each<[string, (saved: any) => any, string]>([
      ["null", () => null, NOT_SAVED],
      ["another object", () => ({}), NOT_SAVED],
      ["no model", (saved) => ({ ...saved, model: undefined }), NOT_SAVED],
      ["an unknown state", (saved) => ({ ...saved, state: "OTHER" }), NOT_SAVED],
      ["no clock", (saved) => ({ ...saved, millisFromStart: null }), NOT_SAVED],
      ["no last id", (saved) => ({ ...saved, lastExecutionId: undefined }), NOT_SAVED],
      ["no errors", (saved) => ({ ...saved, errors: undefined }), NOT_SAVED],
      ["no ids", (saved) => ({ ...saved, executionIds: undefined }), NOT_SAVED],
      ["no statuses", (saved) => ({ ...saved, currentNodeIds: undefined }), "must be a list"],
      [
        "an active node that is not on the canvas",
        (saved) => ({ ...saved, currentNodeIds: [nodeStatus("x", false, 0)] }),
        "Status for missing node x",
      ],
      ...[0, 1.5, "2", 3].map((executionId): [string, (saved: any) => any, string] => [
        `the id ${JSON.stringify(executionId)}`,
        (saved) => ({ ...saved, executionIds: [{ arrowId: "loop-done", executionId }] }),
        `Invalid executionId ${executionId}`,
      ]),
    ])("throws and changes nothing with %s", async (_label, edit, message) => {
      const canvas = await playFlow(waitsFor(sleeping(1000)));
      await stepAfter(50, canvas);
      const saved = canvas.serializeModelAndState();
      // The rest is valid, and different: nothing of it can be loaded
      const other = {
        ...JSON.parse(saved),
        model: { other: true },
        state: "PAUSED",
        millisFromStart: 7,
        time: 7,
        errors: [{ timestamp: 7, nodeId: "loop", errorMessage: "other" }],
        currentNodeIds: [nodeStatus("done", false, 0)],
      };
      const bad = JSON.stringify(edit(other));
      expect(() => canvas.loadModelAndState(bad)).toThrow(message);
      expect(() => canvas.loadModelAndState(saved.slice(1))).toThrow(SyntaxError);
      expect(canvas.serializeModelAndState()).toBe(saved);
      expect(await stepAfter(1000, canvas)).toBe("running");
    });
  });

  it("only removes the contexts from internal", async () => {
    const canvas = await playFlow((spec) => {
      waitsFor(sleeping(1000))(spec);
      spec.model.internal = { mine: 1, function: 2 };
    });
    await stepAfter(0, canvas);
    expect(Object.keys(canvas.model.internal)).toHaveLength(3);
    await stepAfter(1000, canvas);
    expect(canvas.model.internal).toEqual({ mine: 1, function: 2 });
  });

  it.each([
    ["Execution", 7, "exec7", 8, "exec8"],
    ["Function", "7.0.a", "fun7_0_a", "7.0.b", "fun7_0_b"],
  ])("reads, writes and destroys a context: %s", (kind, id, key, otherId, otherKey) => {
    const canvas: any = new FlowCanvasExecution();
    canvas.model = { counter: 1 };
    const read = (path: string) => canvas[`read${kind}ContextPath`](id, path);

    // Neither reading nor destroying creates it
    expect(read("a.b")).toBeUndefined();
    canvas[`destroy${kind}ContextPath`](id);
    expect(canvas.model).toEqual({ counter: 1 });

    // The values are copies
    const value = { n: 1 };
    canvas[`write${kind}ContextPath`](id, "a.b", value);
    value.n = 2;
    read("a.b").n = 3;
    expect(read("a")).toEqual({ b: { n: 1 } });

    canvas[`write${kind}ContextPath`](otherId, "c", 5);
    expect(canvas.model).toEqual({
      counter: 1,
      internal: { [key]: { a: { b: { n: 1 } } }, [otherKey]: { c: 5 } },
    });
    canvas[`destroy${kind}ContextPath`](id);
    expect(canvas.model).toEqual({ counter: 1, internal: { [otherKey]: { c: 5 } } });
    canvas[`destroy${kind}ContextPath`](otherId);
    expect(canvas.model).toEqual({ counter: 1 });
  });
});

// A node that keeps failing waits longer before each try and, once it dies,
// its onError arrows take the run elsewhere
describe("FlowCanvasExecution failures", () => {
  it("follows the onError arrow of a node that dies, with its error in the model", async () => {
    // "loop" can't notify, so it dies on its last try. Its onError arrow
    // leads to "fallback", an end node that keeps the reason of the failure.
    const canvas = await loadFlow("flow002.json", (spec) => {
      withNotify(spec);
      spec.nodes.push({
        id: "fallback",
        type: "",
        isEnd: true,
        executions: [
          {
            name: "assign",
            inputs: [
              { name: "in", source: { type: "VAR", variable: "lastError.errorMessage", constant: null } },
            ],
            outputs: [
              { name: "out", source: { type: "VAR", variable: "failureReason", constant: null } },
            ],
          },
        ],
      });
      spec.arrows.push({
        id: "loop-fallback",
        kind: "onError",
        originNodeId: "loop",
        originAnchor: "bottom",
        destinationNodeId: "fallback",
        destinationAnchor: "top",
      });
    });
    canvas.registerFunctionExecutor(new FunNotify(Infinity));
    const taken: any[] = [];
    canvas.subscribeEngine("arrowTaken", (data) => {
      taken.push(data);
    });
    const tries = FlowCanvasExecution.MAX_TRIES;

    // The tries before the last one fail and the node waits for the next one
    await canvas.execute();
    for (let i = 2; i < tries; i++) {
      await retryStep(canvas);
    }
    expect(canvas.currentNodeIds).toEqual([
      nodeStatus("loop", false, tries - 1, 1, now + canvas.retryDelay(tries - 1)),
    ]);
    expect(canvas.getRunState()).toBe("running");
    expect(taken).toEqual([]);

    // The last try fails: the node dies, its error goes to the model, and
    // its onError arrow takes the run to "fallback"
    await retryStep(canvas);
    const lastError = { nodeId: "loop", errorMessage: "network down", timestamp: now };
    expect(canvas.model.lastError).toEqual(lastError);
    expect(taken).toEqual([
      { arrowId: "loop-fallback", kind: "onError", originNodeId: "loop", destinationNodeId: "fallback" },
    ]);
    expect(canvas.currentNodeIds).toEqual([nodeStatus("fallback", false, 0)]);

    // "fallback" runs and the run finishes there, not at "done"
    await canvas.execute();
    expect(canvas.model).toEqual({ counter: 1, lastError, failureReason: "network down" });
    expect(canvas.currentNodeIds).toEqual([nodeStatus("fallback", true, 0)]);
    expect(canvas.getRunState()).toBe("finished");
    expect(canvas.errors).toHaveLength(tries);
  });

  it("waits longer before each new try, doubling the delay up to its max", async () => {
    // Enough tries to reach the max delay
    class PatientCanvas extends FlowCanvasExecution {
      static override MAX_TRIES = 9;
    }
    const spec = await readFlow("flow002.json");
    nodeSpec(spec, "loop").executions = [{ name: "fail", inputs: [], outputs: [] }];
    const canvas = new PatientCanvas();
    await canvas.loadJson(spec);
    canvas.registerFunctionExecutor(new FunFail());
    const started = vi.fn();
    canvas.subscribeEngine("nodeStarted", started);

    const delays: number[] = [];
    await canvas.execute();
    for (let failures = 1; failures < PatientCanvas.MAX_TRIES; failures++) {
      const retryAt = canvas.currentNodeIds[0]!.retryAt;
      delays.push(retryAt - now);

      // 1 ms before its retryAt the node is skipped, and the run still
      // counts it as running
      now = retryAt - 1;
      await canvas.execute();
      expect(started).toHaveBeenCalledTimes(failures);
      expect(canvas.getRunState()).toBe("running");

      // At its retryAt it is tried again
      now = retryAt;
      await canvas.execute();
      expect(started).toHaveBeenCalledTimes(failures + 1);
    }

    // RETRY_BASE_DELAY (1s), doubled after each failure, at most
    // RETRY_MAX_DELAY (60s)
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000]);
    // The last try killed the node: it has no next try to wait for
    expect(canvas.currentNodeIds).toEqual([
      nodeStatus("loop", false, PatientCanvas.MAX_TRIES, 0, 0),
    ]);
    expect(canvas.getRunState()).toBe("stuck");
  });
});

// start() runs the steps in a loop, one every SLEEP millis. The timers and
// Date.now() are fake and move together, with vi.advanceTimersByTimeAsync().
// In flow002 the steps at 0, 100 and 200 run "loop", and the one at 300 runs
// "done" and finishes.
describe("FlowCanvasExecution start, pause and stop", () => {
  const SLEEP = 100;
  const OPTIONS = { millisSleepBetweenExecutions: SLEEP };
  const pass = (millis: number) => vi.advanceTimersByTimeAsync(millis);

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers({ now });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // Only the arrow loop -> done is left, so "loop" waits for counter >= 3
  const withoutSelfArrow = (spec: any) => {
    spec.arrows = spec.arrows.filter((arrow: any) => arrow.id != "loop-loop");
  };

  it("runs the steps until it finishes, and then stops the loop and the clock", async () => {
    const canvas = await loadFlow("flow002.json");
    const steps: number[] = [];
    canvas.subscribeEngine("stepFinished", () => steps.push(canvas.getMillisFromStart()));
    const finished = vi.fn();
    canvas.subscribeEngine("flowFinished", () => finished(canvas.state));
    expect([canvas.state, canvas.getMillisFromStart()]).toEqual(["STOP", 0]);

    await canvas.start(OPTIONS);
    expect([canvas.state, canvas.model.counter]).toEqual(["PLAYING", 0]);
    await pass(1000);
    expect(steps).toEqual([0, 100, 200, 300]);
    expect(canvas.model).toMatchObject({ counter: 3, finished: true });
    expect(finished.mock.calls).toEqual([["FINISHED"]]);
    expect([canvas.state, canvas.getMillisFromStart()]).toEqual(["FINISHED", 300]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("sleeps after a slow step ends, without overlapping it", async () => {
    const canvas = await loadFlow("flow002.json");
    class FunSlow extends FunIncrement {
      override async internalExecute(data: any, runner: SimpleStateRunner): Promise<any> {
        await new Promise((resolve) => setTimeout(resolve, 250));
        return super.internalExecute(data, runner);
      }
    }
    canvas.registerFunctionExecutor(new FunSlow());
    const started: number[] = [];
    canvas.subscribeEngine("nodeStarted", () => started.push(canvas.getMillisFromStart()));
    await canvas.start(OPTIONS);
    await pass(5000);
    expect(started).toEqual([0, 350, 700, 1050]);
  });

  it.each([-1, NaN, Infinity, undefined, "100"])("rejects a sleep of %s", async (sleep: any) => {
    const canvas = await loadFlow("flow002.json");
    await expect(canvas.start({ millisSleepBetweenExecutions: sleep })).rejects.toThrow(
      "millisSleepBetweenExecutions must be 0 or more",
    );
    expect(canvas.state).toBe("STOP");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps running steps while an arrow sleeps, until it moves on", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => {
      withoutSelfArrow(spec);
      spec.arrows[0].conditions = sleeping(1000);
    });
    await canvas.start(OPTIONS);
    await pass(5000);
    // The arrow is taken at 1000, and "done" runs in the next step
    expect([canvas.state, canvas.getMillisFromStart()]).toEqual(["FINISHED", 1100]);
    expect(canvas.model).toEqual({ counter: 1, lastCounter: 1, finished: true });
  });

  it("runs no steps while paused, and doesn't count that time", async () => {
    const canvas = await loadFlow("flow002.json");
    await canvas.start(OPTIONS);
    await pass(50);
    await canvas.pause();
    const paused = canvas.getJson();
    await pass(5000);
    // Neither from the app
    await canvas.execute();
    await canvas.pause();
    expect([canvas.state, canvas.getMillisFromStart()]).toEqual(["PAUSED", 50]);
    expect(canvas.getJson()).toEqual(paused);
    expect(vi.getTimerCount()).toBe(0);

    // It can resume with another sleep
    await canvas.start({ millisSleepBetweenExecutions: 10 });
    await pass(15);
    expect(canvas.model.counter).toBe(3);
    expect(canvas.getMillisFromStart()).toBe(65);
  });

  it("only pauses while playing", async () => {
    const canvas = await loadFlow("flow002.json");
    await canvas.pause();
    expect(canvas.state).toBe("STOP");
    await canvas.start(OPTIONS);
    await pass(1000);
    await canvas.pause();
    expect(canvas.state).toBe("FINISHED");
  });

  it("runs no step if it is paused right after start()", async () => {
    const canvas = await loadFlow("flow002.json");
    const started = canvas.start(OPTIONS);
    const paused = canvas.pause();
    await Promise.all([started, paused]);
    await pass(1000);
    expect([canvas.state, canvas.model.counter]).toEqual(["PAUSED", 0]);
  });

  it("keeps a single loop when start() is called again", async () => {
    const canvas = await loadFlow("flow002.json");
    await canvas.start(OPTIONS);
    await pass(50);
    // Already playing: neither the clock nor the loop restart
    await canvas.start(OPTIONS);
    expect(canvas.getMillisFromStart()).toBe(50);
    expect(vi.getTimerCount()).toBe(1);
    expect(canvas.model.counter).toBe(1);
  });

  it("keeps a single loop when it resumes during the step it was paused in", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => {
      nodeSpec(spec, "loop").executions.push({ name: "slow", inputs: [], outputs: [] });
    });
    class FunSlow extends FunctionExecutor {
      async internalExecute(): Promise<any> {
        await new Promise((resolve) => setTimeout(resolve, 30));
        return {};
      }
      getFunctionSpec(): FunctionType {
        return { name: "slow", inputs: [], outputs: [] };
      }
    }
    canvas.registerFunctionExecutor(new FunSlow());
    await canvas.start(OPTIONS);
    await pass(10);
    await canvas.pause();
    await canvas.start(OPTIONS);
    await pass(50);
    expect(canvas.model.counter).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("stops the loop, and start() then begins a new run", async () => {
    const canvas = await loadFlow("flow002.json");
    await canvas.start(OPTIONS);
    await pass(150);
    await canvas.stop();
    await pass(1000);
    await canvas.execute();
    expect([canvas.state, canvas.getRunState()]).toEqual(["STOP", "idle"]);
    expect(canvas.getMillisFromStart()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    // The model is kept
    expect(canvas.model.counter).toBe(2);

    await canvas.start(OPTIONS);
    expect(canvas.currentNodeIds).toEqual([nodeStatus("loop", false, 0)]);
    await pass(30);
    expect(canvas.getMillisFromStart()).toBe(30);
    expect(canvas.model.counter).toBe(3);
  });

  it("stops from a pause", async () => {
    const canvas = await loadFlow("flow002.json");
    await canvas.start(OPTIONS);
    await pass(50);
    await canvas.pause();
    await canvas.stop();
    expect([canvas.state, canvas.getMillisFromStart()]).toEqual(["STOP", 0]);
  });

  it("can start again from a flowFinished listener", async () => {
    const canvas = await loadFlow("flow002.json");
    let runs = 0;
    canvas.subscribeEngine("flowFinished", () => {
      runs++;
      if (runs < 3) {
        canvas.model.counter = 0;
        void canvas.start(OPTIONS);
      }
    });
    await canvas.start(OPTIONS);
    await pass(5000);
    expect(runs).toBe(3);
    expect([canvas.state, canvas.model.counter]).toEqual(["FINISHED", 3]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts a canvas built by hand from its start nodes", async () => {
    const canvas = new FlowCanvasExecution();
    await canvas.addNode({ id: "only", type: "", isStart: true, isEnd: true } as any);
    await canvas.start(OPTIONS);
    await pass(0);
    expect(canvas.state).toBe("FINISHED");
  });

  it("continues a loaded run from its active nodes", async () => {
    const canvas = await loadFlow("flow002.json");
    await canvas.start(OPTIONS);
    await pass(150);
    const saved = JSON.parse(JSON.stringify(canvas.getJson()));

    // Loading replaces the run, so it is not playing any more
    await canvas.loadJson(saved);
    await pass(1000);
    expect([canvas.state, canvas.getMillisFromStart()]).toEqual(["STOP", 0]);
    expect(canvas.getJson()).toEqual(saved);
    await canvas.start(OPTIONS);
    await pass(0);
    expect(canvas.model.counter).toBe(3);
  });

  it("loads a run saved while playing as paused, and start() resumes its clock", async () => {
    const canvas = await loadFlow("flow002.json");
    await canvas.start(OPTIONS);
    await pass(150);
    const saved = canvas.serializeModelAndState();
    expect(JSON.parse(saved)).toMatchObject({ state: "PLAYING", millisFromStart: 150 });
    await canvas.stop();

    // The time it was saved doesn't count
    await pass(10_000);
    const other = await loadFlow("flow002.json");
    other.loadModelAndState(saved);
    await pass(10_000);
    expect([other.state, other.getMillisFromStart(), other.model.counter]).toEqual(["PAUSED", 150, 2]);
    await other.start(OPTIONS);
    await pass(50);
    expect([other.state, other.getMillisFromStart(), other.model.counter]).toEqual(["PLAYING", 200, 3]);
    await pass(1000);
    expect([other.state, other.getMillisFromStart()]).toEqual(["FINISHED", 250]);
  });

  it.each([
    {
      state: "STOP",
      millis: 0,
      drive: async (canvas: FlowCanvasExecution) => {
        await canvas.execute();
        await canvas.execute();
      },
    },
    {
      state: "PAUSED",
      millis: 150,
      drive: async (canvas: FlowCanvasExecution) => {
        await canvas.start(OPTIONS);
        await pass(150);
        await canvas.pause();
      },
    },
    {
      state: "FINISHED",
      millis: 300,
      drive: async (canvas: FlowCanvasExecution) => {
        await canvas.start(OPTIONS);
        await pass(1000);
      },
    },
  ])("loads a run saved in $state as it was", async ({ state, millis, drive }) => {
    const canvas = await loadFlow("flow002.json");
    await drive(canvas);
    const saved = canvas.serializeModelAndState();
    const other = await loadFlow("flow002.json");
    await pass(1000);
    other.loadModelAndState(saved);
    expect(other.serializeModelAndState()).toBe(saved);
    expect([other.state, other.getMillisFromStart()]).toEqual([state, millis]);
  });

  it("stops the loop when a saved run is loaded while it plays", async () => {
    const canvas = await loadFlow("flow002.json");
    await canvas.start(OPTIONS);
    await pass(50);
    const saved = canvas.serializeModelAndState();
    await pass(100);
    expect(canvas.model.counter).toBe(2);
    canvas.loadModelAndState(saved);
    expect(vi.getTimerCount()).toBe(0);
    await pass(1000);
    expect([canvas.state, canvas.getMillisFromStart(), canvas.model.counter]).toEqual(["PAUSED", 50, 1]);
  });

  it("can't load a saved run during a step, and keeps playing", async () => {
    const canvas = await loadFlow("flow002.json");
    const saved = canvas.serializeModelAndState();
    canvas.registerFunctionExecutor(new FunSlowIncrement());
    await canvas.start(OPTIONS);
    await pass(1);
    expect(() => canvas.loadModelAndState(saved)).toThrow("Cannot load while execute() is running");
    await pass(50);
    expect(() => canvas.loadModelAndState("{}")).toThrow("Not a run saved");
    expect([canvas.state, canvas.getMillisFromStart()]).toEqual(["PLAYING", 51]);
    await pass(1000);
    expect([canvas.state, canvas.model.counter]).toEqual(["FINISHED", 3]);
  });

  it("keeps playing if loadJson() fails", async () => {
    const canvas = await loadFlow("flow002.json");
    await canvas.start(OPTIONS);
    await pass(50);
    await expect(
      canvas.loadJson({ id: "bad", nodes: [], arrows: [], currentNodeIds: [nodeStatus("x", false, 0)] }),
    ).rejects.toThrow("missing node");
    expect([canvas.state, canvas.getMillisFromStart()]).toEqual(["PLAYING", 50]);
    await pass(1000);
    expect(canvas.state).toBe("FINISHED");
  });

  it("restarts the clock on reset(), and keeps playing", async () => {
    const canvas = await loadFlow("flow002.json");
    await canvas.start(OPTIONS);
    await pass(50);
    await canvas.reset();
    await pass(10);
    expect([canvas.state, canvas.getMillisFromStart()]).toEqual(["PLAYING", 10]);
    await pass(1000);
    expect(canvas.state).toBe("FINISHED");
  });

  it("keeps playing while it waits, until the app changes the model", async () => {
    const canvas = await loadFlow("flow002.json", withoutSelfArrow);
    await canvas.start(OPTIONS);
    await pass(1050);
    expect([canvas.state, canvas.getRunState()]).toEqual(["PLAYING", "waiting"]);
    expect(canvas.model.counter).toBe(1);
    canvas.model.counter = 3;
    await pass(200);
    expect(canvas.state).toBe("FINISHED");
  });

  it("retries a failing node, and keeps playing once stuck until stop()", async () => {
    const canvas = await loadFlow("flow002.json", withNotify);
    const notify = new FunNotify(Infinity);
    canvas.registerFunctionExecutor(notify);
    await canvas.start(OPTIONS);
    // Tries at 0, 1000 and 3000
    await pass(2950);
    expect(canvas.errors.length).toBe(2);
    await pass(1000);
    expect(canvas.errors.length).toBe(3);
    expect([canvas.state, canvas.getRunState()]).toEqual(["PLAYING", "stuck"]);
    await canvas.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("finishes if it was paused during its last step", async () => {
    const canvas = await loadFlow("flow002.json");
    canvas.subscribeEngine("nodeFinished", ({ nodeId }) => {
      if (nodeId == "done") {
        void canvas.pause();
      }
    });
    await canvas.start(OPTIONS);
    await pass(1000);
    expect(canvas.state).toBe("FINISHED");
  });

  it("finishes when the last node that waited is removed", async () => {
    const canvas = await loadFlow("flow002.json", (spec) => {
      withoutSelfArrow(spec);
      nodeSpec(spec, "done").isStart = true;
    });
    const finished = vi.fn();
    canvas.subscribeEngine("flowFinished", finished);
    await canvas.start(OPTIONS);
    await pass(150);
    expect([canvas.state, canvas.getRunState()]).toEqual(["PLAYING", "waiting"]);
    await canvas.removeNode("loop");
    await pass(1000);
    expect(canvas.state).toBe("FINISHED");
    expect(finished).toHaveBeenCalledTimes(1);
  });

  it("keeps playing when a node is removed while it runs", async () => {
    const canvas = await loadFlow("flow002.json");
    canvas.subscribeEngine("nodeStarted", () => canvas.removeNode("loop"));
    await canvas.start(OPTIONS);
    await pass(1050);
    expect([canvas.state, canvas.getRunState()]).toEqual(["PLAYING", "idle"]);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("keeps running steps when a listener removes another node of the same step", async () => {
    const canvas = await loadFlow("flow002.json", withAlone);
    canvas.subscribeEngine("nodeStarted", () => canvas.removeNode("alone"));
    await canvas.start(OPTIONS);
    await pass(1000);
    expect(canvas.model).toMatchObject({ counter: 3, finished: true });
    expect([canvas.state, canvas.getMillisFromStart()]).toEqual(["FINISHED", 300]);
  });

  it("leaves the state in STOP when it is only driven with execute()", async () => {
    const canvas = await loadFlow("flow002.json");
    await runFlow002(canvas);
    expect([canvas.state, canvas.getRunState()]).toEqual(["STOP", "finished"]);
    expect(canvas.getMillisFromStart()).toBe(0);
  });

  // A function gets the canvas as its runner
  class FunRunner extends FunctionExecutor {
    millis: number[] = [];
    private action: "pause" | "stop";

    constructor(action: "pause" | "stop") {
      super();
      this.action = action;
    }

    async internalExecute(_data: any, runner: SimpleStateRunner): Promise<any> {
      this.millis.push(runner.getMillisFromStart());
      await runner[this.action]();
      return {};
    }

    getFunctionSpec(): FunctionType {
      return { name: "runner", inputs: [], outputs: [] };
    }
  }

  it.each<{ action: "pause" | "stop"; state: string; active: FlowNodeStatus[] }>([
    // The step ends as usual: the self-arrow activates "loop" again
    { action: "pause", state: "PAUSED", active: [nodeStatus("loop", false, 0)] },
    // The arrows of "loop" are not taken
    { action: "stop", state: "STOP", active: [] },
  ])("lets a function $action the flow that runs it", async ({ action, state, active }) => {
    const canvas = await loadFlow("flow002.json", (spec) => {
      nodeSpec(spec, "loop").executions.push({ name: "runner", inputs: [], outputs: [] });
    });
    const fun = new FunRunner(action);
    canvas.registerFunctionExecutor(fun);
    await canvas.start(OPTIONS);
    await pass(1000);
    expect(fun.millis).toEqual([0]);
    expect(canvas.state).toBe(state);
    expect(canvas.currentNodeIds).toEqual(active);
    expect(canvas.model.counter).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  // getMillisFromStart() used as a value: directly, or as the input of another function
  const fun = (name: string, inputs: any[] = []) => ({
    type: "FUN",
    variable: "",
    constant: null,
    func: { name, inputs, outputs: [] },
  });
  it.each([
    { label: "getMillisFromStart()", a: fun("getMillisFromStart") },
    { label: "sum(getMillisFromStart())", a: fun("sum", [{ name: "in1", source: fun("getMillisFromStart") }]) },
  ])("takes an arrow after some time playing, with $label", async ({ a }) => {
    const canvas = await loadFlow("flow002.json", (spec) => {
      withoutSelfArrow(spec);
      spec.arrows[0].conditions = {
        kind: "LEAF",
        a,
        type: ">=",
        b: { type: "CONS", variable: "", constant: 500 },
      };
    });
    await canvas.start(OPTIONS);
    await pass(250);
    // The pause doesn't count
    await canvas.pause();
    await pass(10_000);
    await canvas.start(OPTIONS);
    await pass(200);
    expect([canvas.getMillisFromStart(), canvas.getRunState()]).toEqual([450, "waiting"]);
    await pass(300);
    expect(canvas.state).toBe("FINISHED");
  });

  // subscribeRunner() tells the changes of the state, and each step
  describe("runner events", () => {
    const RUNNER_EVENTS: StateRunEvents[] = [
      "START",
      "PAUSE",
      "STOP",
      "EXECUTE_START",
      "EXECUTE_END",
    ];

    // Records the given runner events as [name, state, millisFromStart]
    function recordRunner(canvas: FlowCanvasExecution, names = RUNNER_EVENTS) {
      const log: [string, string, number][] = [];
      for (const name of names) {
        canvas.subscribeRunner(name, (data, eventName) => {
          log.push([eventName, data.state, data.millisFromStart]);
        });
      }
      return log;
    }
    const STATE_EVENTS: StateRunEvents[] = ["START", "PAUSE", "STOP"];

    it("reports a run, whose last step has the state FINISHED", async () => {
      const canvas = await loadFlow("flow002.json");
      const log = recordRunner(canvas);
      await canvas.start(OPTIONS);
      await pass(1000);
      expect(log).toEqual([
        ["START", "PLAYING", 0],
        ["EXECUTE_START", "PLAYING", 0],
        ["EXECUTE_END", "PLAYING", 0],
        ["EXECUTE_START", "PLAYING", 100],
        ["EXECUTE_END", "PLAYING", 100],
        ["EXECUTE_START", "PLAYING", 200],
        ["EXECUTE_END", "PLAYING", 200],
        ["EXECUTE_START", "PLAYING", 300],
        ["EXECUTE_END", "FINISHED", 300],
      ]);
    });

    it("reports start(), pause() and stop() only when they change the state", async () => {
      const canvas = await loadFlow("flow002.json");
      const log = recordRunner(canvas, STATE_EVENTS);
      await canvas.pause();
      await canvas.stop();
      expect(log).toEqual([]);
      await canvas.start(OPTIONS);
      await canvas.start(OPTIONS);
      await pass(50);
      await canvas.pause();
      await canvas.pause();
      await pass(1000);
      await canvas.start(OPTIONS);
      await pass(10);
      await canvas.stop();
      await canvas.stop();
      expect(log).toEqual([
        ["START", "PLAYING", 0],
        ["PAUSE", "PAUSED", 50],
        ["START", "PLAYING", 50],
        ["STOP", "STOP", 0],
      ]);
    });

    it("keeps the order of calls that are not awaited", async () => {
      const canvas = await loadFlow("flow002.json");
      const log = recordRunner(canvas, STATE_EVENTS);
      // From idle, start() begins a new run
      await canvas.stop();
      await Promise.all([canvas.start(OPTIONS), canvas.pause(), canvas.stop()]);
      expect(log.map(([name]) => name)).toEqual(["START", "PAUSE", "STOP"]);
    });

    it("reports STOP when loadJson() or reset() take the state to it", async () => {
      const spec = await readFlow("flow002.json");
      const canvas = await loadFlow("flow002.json");
      const log = recordRunner(canvas, ["STOP"]);
      await canvas.loadJson(spec);
      expect(log).toEqual([]);

      await canvas.start(OPTIONS);
      const bad = { ...spec, currentNodeIds: [nodeStatus("x", false, 0)] };
      await expect(canvas.loadJson(bad)).rejects.toThrow("missing node");
      expect(log).toEqual([]);
      await canvas.loadJson(spec);
      expect(log).toEqual([["STOP", "STOP", 0]]);

      await canvas.start(OPTIONS);
      await pass(1000);
      expect([canvas.state, log.length]).toEqual(["FINISHED", 1]);
      await canvas.reset();
      expect(log.length).toBe(2);
    });

    it("reports PAUSE or STOP when loadModelAndState() takes the state to it", async () => {
      const canvas = await loadFlow("flow002.json");
      const stopped = canvas.serializeModelAndState();
      await canvas.start(OPTIONS);
      await pass(50);
      const playing = canvas.serializeModelAndState();
      await pass(1000);
      const finished = canvas.serializeModelAndState();

      const log = recordRunner(canvas);
      canvas.loadModelAndState(playing);
      canvas.loadModelAndState(playing);
      canvas.loadModelAndState(stopped);
      canvas.loadModelAndState(stopped);
      // There is no event for FINISHED
      canvas.loadModelAndState(finished);
      expect(canvas.state).toBe("FINISHED");
      expect(log).toEqual([
        ["PAUSE", "PAUSED", 50],
        ["STOP", "STOP", 0],
      ]);
    });

    it("reports the steps of a flow driven with execute(), but not the skipped ones", async () => {
      const canvas = await loadFlow("flow002.json");
      const log = recordRunner(canvas);
      await Promise.all([canvas.execute(), canvas.execute()]);
      expect(log).toEqual([
        ["EXECUTE_START", "STOP", 0],
        ["EXECUTE_END", "STOP", 0],
      ]);
      await canvas.start(OPTIONS);
      await canvas.pause();
      log.length = 0;
      await canvas.execute();
      expect(log).toEqual([]);
    });

    it("can load another flow on EXECUTE_END, once the step in progress is over", async () => {
      const spec = await readFlow("flow002.json");
      const canvas = await loadFlow("flow002.json");
      canvas.registerFunctionExecutor(new FunSlowIncrement());
      await canvas.start(OPTIONS);
      await pass(1);
      await canvas.stop();
      await expect(canvas.loadJson(spec)).rejects.toThrow("Cannot load while");

      const loaded = vi.fn();
      const unsubscribe = canvas.subscribeRunner("EXECUTE_END", () => {
        unsubscribe();
        return canvas.loadJson({ ...spec, id: "other" }).then(loaded);
      });
      await pass(10);
      expect(loaded).toHaveBeenCalledTimes(1);
      expect([canvas.id, canvas.getRunState()]).toEqual(["other", "running"]);
    });

    it("can start again from a STOP listener", async () => {
      const canvas = await loadFlow("flow002.json");
      const log = recordRunner(canvas, STATE_EVENTS);
      const unsubscribe = canvas.subscribeRunner("STOP", () => {
        unsubscribe();
        void canvas.start(OPTIONS);
      });
      await canvas.start(OPTIONS);
      await canvas.stop();
      expect(log.map(([name]) => name)).toEqual(["START", "STOP", "START"]);
      expect(canvas.state).toBe("PLAYING");
      expect(vi.getTimerCount()).toBe(1);
    });

    it("is a topic apart from the events of the flow", async () => {
      const canvas = await loadFlow("flow002.json", (spec) => withTick(spec, "START"));
      const fromRunner = vi.fn();
      const fromFlow = vi.fn();
      canvas.subscribeRunner("START", (data) => fromRunner(data));
      canvas.subscribe("START", (data) => fromFlow(data));
      await canvas.start(OPTIONS);
      await pass(1000);
      expect(fromRunner.mock.calls).toEqual([[{ state: "PLAYING", millisFromStart: 0 }]]);
      expect(fromFlow.mock.calls).toEqual([[1], [2], [3]]);
    });

    it("lets a function hear the runner that runs it, and unsubscribe", async () => {
      // Runs until the flow is stopped
      class FunUntilStop extends FunctionExecutor {
        ended = 0;
        async internalExecute(_data: any, runner: SimpleStateRunner): Promise<any> {
          await new Promise<void>((resolve) => {
            const unsubscribe = runner.subscribeRunner("STOP", () => {
              unsubscribe();
              this.ended++;
              resolve();
            });
          });
          return {};
        }
        getFunctionSpec(): FunctionType {
          return { name: "untilStop", inputs: [], outputs: [] };
        }
      }
      const canvas = await loadFlow("flow002.json", (spec) => {
        nodeSpec(spec, "loop").executions.push({ name: "untilStop", inputs: [], outputs: [] });
      });
      const fun = new FunUntilStop();
      canvas.registerFunctionExecutor(fun);
      const steps = recordRunner(canvas, ["EXECUTE_END"]);
      await canvas.start(OPTIONS);
      await pass(5000);
      expect(steps).toEqual([]);
      await canvas.stop();
      await pass(0);
      expect(steps).toEqual([["EXECUTE_END", "STOP", 0]]);

      await canvas.start(OPTIONS);
      await pass(0);
      await canvas.stop();
      expect(fun.ended).toBe(2);
    });
  });
});
