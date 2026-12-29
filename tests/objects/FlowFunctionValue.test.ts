import { describe, it, expect } from "vitest";

import { FlowCanvasExecution } from "../../src/objects/flow/FlowCanvasExecution.js";
import {
  dynamicVariableToText,
  evaluateCompositeCondition,
  evaluateCompositeConditionAsync,
  evaluateCondition,
  resolveDynamicVariable,
  resolveDynamicVariableAsync,
} from "../../src/objects/variables/dynamic-variable-tools.js";
import {
  FunctionExecutor,
  type FunctionType,
} from "../../src/objects/variables/functions/FunctionType.js";
import type {
  CompositeConditionDataType,
  ConditionType,
  DynamicVariableRef,
  LeafConditionDataType,
} from "../../src/objects/variables/types/DynamicVariables.js";

// Reference to a value at a path inside the model
function v(variable: string): DynamicVariableRef {
  return { type: "VAR", variable, constant: null };
}

// Constant value
function c(constant: any): DynamicVariableRef {
  return { type: "CONS", variable: "", constant };
}

// First output of a function. The constant must never be used.
function f(
  name: string,
  inputs: { [name: string]: DynamicVariableRef } = {},
  outputs: FunctionType["outputs"] = [],
): DynamicVariableRef {
  return {
    type: "FUN",
    variable: "",
    constant: "stale",
    func: {
      name,
      inputs: Object.entries(inputs).map(([name, source]) => ({ name, source })),
      outputs,
    },
  };
}

function leaf(
  a: DynamicVariableRef,
  type: ConditionType,
  b: DynamicVariableRef,
  negated = false,
): LeafConditionDataType {
  return { kind: "LEAF", a, type, b, negated };
}

function group(...list: CompositeConditionDataType[]): CompositeConditionDataType {
  return { kind: "GROUP", list };
}

// Two outputs: total, then half. Fails with a negative amount. It can be held
// until release() to act as a slow function.
class FunScore extends FunctionExecutor {
  calls = 0;
  gate: Promise<void> | null = null;

  async internalExecute(data: any): Promise<any> {
    this.calls++;
    await this.gate;
    if (data.amount < 0) {
      throw new Error("negative amount");
    }
    return { total: data.amount * 10, half: data.amount * 5 };
  }

  getFunctionSpec(): FunctionType {
    return {
      name: "score",
      inputs: [{ name: "amount", valueType: "number", required: true, source: c(null) }],
      outputs: [
        { name: "total", valueType: "number", source: c(null) },
        { name: "half", valueType: "number", source: c(null) },
      ],
    };
  }
}

// a (start) -> b (end), with the given conditions
async function twoNodes(
  conditions: CompositeConditionDataType,
  model: any = {},
  executions: FunctionType[] = [],
) {
  const canvas = new FlowCanvasExecution();
  const score = new FunScore();
  canvas.registerFunctionExecutor(score);
  await canvas.loadJson({
    id: "flow",
    nodes: [
      { id: "a", type: "", isStart: true, executions },
      { id: "b", type: "", isEnd: true },
    ],
    arrows: [
      {
        id: "ab",
        originNodeId: "a",
        originAnchor: "right",
        destinationNodeId: "b",
        destinationAnchor: "left",
        conditions,
      },
    ],
    model,
  });
  const failed: any[] = [];
  canvas.subscribeEngine("arrowFailed", (data) => failed.push(data));
  return { canvas, score, failed };
}

function activeIds(canvas: FlowCanvasExecution): string[] {
  return canvas.currentNodeIds.map((status) => status.nodeId);
}

const lookup = (score: FunScore) => (name: string) => (name == "score" ? score : undefined);

describe("FUN values", () => {
  it("is the first output, without writing in the model", async () => {
    const model = { n: 2 };
    const ref = f("score", { amount: v("n") }, [{ name: "total", source: v("written") }]);
    expect(await resolveDynamicVariableAsync(ref, model, lookup(new FunScore()))).toBe(20);
    expect(model).toEqual({ n: 2 });
  });

  it("is the first output of the ref when it lists them, else of the function", async () => {
    const find = lookup(new FunScore());
    const half = f("score", { amount: c(2) }, [{ name: "half", source: c(null) }]);
    expect(await resolveDynamicVariableAsync(half, {}, find)).toBe(10);
    expect(await resolveDynamicVariableAsync(f("score", { amount: c(2) }), {}, find)).toBe(20);
  });

  it("can have functions as inputs", async () => {
    const ref = f("score", { amount: f("score", { amount: v("n") }) });
    expect(await resolveDynamicVariableAsync(ref, { n: 1 }, lookup(new FunScore()))).toBe(100);
  });

  it("rejects without a function, or with one that isn't registered", async () => {
    const find = lookup(new FunScore());
    await expect(resolveDynamicVariableAsync(f("nope"), {}, find)).rejects.toThrow(
      "No executor with name nope",
    );
    const empty: DynamicVariableRef = { type: "FUN", variable: "", constant: null };
    await expect(resolveDynamicVariableAsync(empty, {}, find)).rejects.toThrow("No executor");
  });

  it("is never the constant, nor true, in the synchronous functions", () => {
    const ref = f("score", { amount: c(1) });
    expect(resolveDynamicVariable(ref, {})).toBeUndefined();
    expect(evaluateCondition(leaf(ref, "==", ref), {})).toBe(false);
    expect(evaluateCondition(leaf(ref, "==", c(1), true), {})).toBe(false);
    expect(evaluateCompositeCondition(leaf(ref, "==", c(10)), {})).toBe(false);
  });

  it("only runs the functions needed for the result", async () => {
    const score = new FunScore();
    const run = leaf(f("score", { amount: v("user.points") }), ">", c(5));
    const guard = leaf(v("user.points"), ">", c(0));

    expect(await evaluateCompositeConditionAsync(group(guard, run), {}, lookup(score))).toBe(false);
    expect(score.calls).toBe(0);
    const model = { user: { points: 1 } };
    expect(await evaluateCompositeConditionAsync(group(guard, run), model, lookup(score))).toBe(true);
    const either = group(guard, { ...run, operator: "OR" });
    expect(await evaluateCompositeConditionAsync(either, model, lookup(score))).toBe(true);
    expect(score.calls).toBe(1);
  });

  it("is shown as the function and its inputs", () => {
    expect(dynamicVariableToText(f("score", { amount: f("increment", { in: v("n") }) }))).toBe(
      "score(increment(n))",
    );
    expect(dynamicVariableToText(f("getDate"))).toBe("getDate()");
    expect(dynamicVariableToText({ type: "FUN", variable: "", constant: null })).toBe("?");
  });
});

describe("FlowCanvasExecution functions in arrows", () => {
  it("follows the arrow once the function gives a true condition", async () => {
    const { canvas, failed } = await twoNodes(
      group(leaf(f("score", { amount: v("n") }), ">=", c(30))),
      { n: 2 },
    );
    await canvas.execute();
    expect(activeIds(canvas)).toEqual(["a"]);
    expect(canvas.getRunState()).toBe("waiting");
    canvas.model.n = 3;
    await canvas.execute();
    expect(activeIds(canvas)).toEqual(["b"]);
    expect(canvas.model).toEqual({ n: 3 });
    expect(failed).toEqual([]);
  });

  it("doesn't follow an arrow whose function fails, even negated, and reports it", async () => {
    const { canvas, failed } = await twoNodes(
      { kind: "GROUP", negated: true, list: [leaf(f("score", { amount: v("n") }), ">", c(5))] },
      { n: -1 },
    );
    await canvas.execute();
    expect(activeIds(canvas)).toEqual(["a"]);
    expect(failed).toEqual([
      {
        arrowId: "ab",
        kind: "onSuccess",
        originNodeId: "a",
        destinationNodeId: "b",
        errorMessage: "negative amount",
      },
    ]);
    expect(canvas.errors).toEqual([]);

    // It is evaluated again on the next step
    canvas.model.n = 0;
    await canvas.execute();
    expect(activeIds(canvas)).toEqual(["b"]);
  });

  it("keeps the new run when reset() is called while a function runs", async () => {
    const { canvas, score } = await twoNodes(leaf(f("score", { amount: c(1) }), "==", c(10)));
    let release = () => {};
    score.gate = new Promise((resolve) => (release = resolve));
    const step = canvas.execute();
    while (score.calls == 0) {
      await Promise.resolve();
    }
    await canvas.reset();
    release();
    await step;
    expect(canvas.currentNodeIds).toMatchObject([{ nodeId: "a", executed: false }]);
  });

  it("doesn't activate a node removed while a function runs", async () => {
    const { canvas, score } = await twoNodes(leaf(f("score", { amount: c(1) }), "==", c(10)));
    let release = () => {};
    score.gate = new Promise((resolve) => (release = resolve));
    const step = canvas.execute();
    while (score.calls == 0) {
      await Promise.resolve();
    }
    await canvas.removeNode("b");
    release();
    await step;
    expect(activeIds(canvas)).toEqual(["a"]);
  });

  it("keeps the functions when the flow is saved and loaded", async () => {
    const { canvas } = await twoNodes(leaf(f("score", { amount: c(1) }), "==", c(10)));
    const saved = JSON.parse(JSON.stringify(canvas.getJson()));
    const other = new FlowCanvasExecution();
    other.registerFunctionExecutor(new FunScore());
    await other.loadJson(saved);
    await other.execute();
    expect(activeIds(other)).toEqual(["b"]);
  });
});

describe("FlowCanvasExecution functions in the inputs of a node", () => {
  const assign = (source: DynamicVariableRef): FunctionType => ({
    name: "assign",
    inputs: [{ name: "in", source }],
    outputs: [{ name: "out", source: v("result") }],
  });

  it("passes the first output to the input", async () => {
    const { canvas } = await twoNodes(group(), { n: 4 }, [assign(f("score", { amount: v("n") }))]);
    await canvas.execute();
    expect(canvas.model).toEqual({ n: 4, result: 40 });
  });

  it("fails the try of the node when the function fails", async () => {
    const { canvas } = await twoNodes(group(), {}, [assign(f("score", { amount: c(-1) }))]);
    await canvas.execute();
    expect(canvas.currentNodeIds).toMatchObject([{ nodeId: "a", executed: false, retryCounter: 1 }]);
    expect(canvas.errors.map((error) => error.errorMessage)).toEqual(["negative amount"]);
  });
});

describe("FlowCanvasExecution validate functions used as values", () => {
  it("accepts valid ones, also as a required input", async () => {
    const nested = f("score", { amount: f("score", { amount: c(1) }) });
    const { canvas } = await twoNodes(group(leaf(nested, ">", c(1))));
    expect(canvas.validate()).toEqual([]);
  });

  it("finds the problems of the ones in arrows, at any depth", async () => {
    const { canvas } = await twoNodes(
      group(
        leaf(f("nope"), "==", f("emit", { name: c("x") })),
        group(leaf(c(1), "==", f("score", { amount: f("score", { amount: c("1") }) }))),
      ),
    );
    expect(canvas.validate()).toEqual([
      {
        severity: "error",
        code: "unknownFunction",
        message: "Arrow ab: no function is registered with the name nope",
        arrowId: "ab",
      },
      {
        severity: "error",
        code: "noOutput",
        message: "Arrow ab (emit): it has no outputs, so it can't be used as a value",
        arrowId: "ab",
      },
      {
        severity: "error",
        code: "invalidInputType",
        message: "Arrow ab (score), input amount (score): the input amount must be number, got string",
        arrowId: "ab",
        connector: "amount",
      },
    ]);
  });

  it("finds the problems of the ones in the inputs of a node", async () => {
    const { canvas } = await twoNodes(group(), {}, [
      { name: "assign", inputs: [{ name: "in", source: f("score") }], outputs: [] },
    ]);
    expect(canvas.validate()).toEqual([
      {
        severity: "error",
        code: "missingInput",
        message: "Node a, function 1 (assign), input in (score): the input amount needs a value",
        nodeId: "a",
        executionIndex: 0,
        connector: "amount",
      },
    ]);
  });
});

// An order is approved when it fits in the credit of the customer, next to
// what they already owe; otherwise a person reviews it. Only uses the
// built-in functions of a canvas.
describe("FlowCanvasExecution order approval with sum", () => {
  const orderTotal = f("sum", { in1: v("order.subtotal"), in2: v("order.shipping") });
  const newDebt = f("sum", { in1: orderTotal, in2: v("customer.debt") });

  const assign = (source: DynamicVariableRef, path: string): FunctionType => ({
    name: "assign",
    inputs: [{ name: "in", source }],
    outputs: [{ name: "out", source: v(path) }],
  });

  async function orderFlow(model: any): Promise<FlowCanvasExecution> {
    const canvas = new FlowCanvasExecution();
    const arrow = (destinationNodeId: string, type: ConditionType) => ({
      id: `to-${destinationNodeId}`,
      originNodeId: "received",
      originAnchor: "right" as const,
      destinationNodeId,
      destinationAnchor: "left" as const,
      conditions: group(leaf(newDebt, type, v("customer.credit"))),
    });
    await canvas.loadJson({
      id: "order",
      nodes: [
        { id: "received", type: "", isStart: true },
        {
          id: "approve",
          type: "",
          isEnd: true,
          executions: [assign(newDebt, "customer.debt"), assign(c("approved"), "order.status")],
        },
        {
          id: "review",
          type: "",
          isEnd: true,
          executions: [assign(c("review"), "order.status")],
        },
      ],
      arrows: [arrow("approve", "<="), arrow("review", ">")],
      model,
    });
    return canvas;
  }

  it.each([
    ["fits in the credit", 50, "approve", "approved", 140],
    ["uses exactly all the credit", 110, "approve", "approved", 200],
    ["goes over the credit because of the debt", 111, "review", "review", 80],
  ])("when the order %s", async (_label, subtotal, endNode, status, debt) => {
    const canvas = await orderFlow({
      order: { subtotal, shipping: 10 },
      customer: { credit: 200, debt: 80 },
    });
    expect(canvas.validate()).toEqual([]);

    // The arrows are evaluated on the first step, without changing the model
    const before = structuredClone(canvas.model);
    await canvas.execute();
    expect(activeIds(canvas)).toEqual([endNode]);
    expect(canvas.model).toEqual(before);

    await canvas.execute();
    expect(canvas.getRunState()).toBe("finished");
    expect(canvas.model.order.status).toBe(status);
    expect(canvas.model.customer.debt).toBe(debt);
    expect(canvas.errors).toEqual([]);
  });

  it("counts a customer without debt as owing 0", async () => {
    const canvas = await orderFlow({
      order: { subtotal: 190, shipping: 10 },
      customer: { credit: 200 },
    });
    await canvas.execute();
    await canvas.execute();
    expect(canvas.model.customer).toEqual({ credit: 200, debt: 200 });
  });
});
