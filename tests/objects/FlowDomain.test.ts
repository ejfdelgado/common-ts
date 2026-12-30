import { readFile } from "node:fs/promises";
import { describe, it, expect, vi } from "vitest";

import type { FlowCanvas } from "../../src/objects/flow/FlowCanvas.js";
import { FlowCanvasExecution } from "../../src/objects/flow/FlowCanvasExecution.js";
import type { FlowDomain } from "../../src/objects/flow/FlowDomain.js";
import { FlowNode, FlowNodeBasic, type FlowNodeSpec } from "../../src/objects/flow/FlowNode.js";
import type {
  FlowValidationCode,
  FlowValidationProblem,
} from "../../src/objects/flow/FlowValidation.js";
import {
  FunctionExecutor,
  type FunctionType,
} from "../../src/objects/variables/functions/FunctionType.js";
import { FunIncrement } from "../../src/objects/variables/functions/miscelaneous/FunIncrement.js";
import type { DynamicVariableRef } from "../../src/objects/variables/types/DynamicVariables.js";

// Reference to a value at a path inside the model
function v(variable: string): DynamicVariableRef {
  return { type: "VAR", variable, constant: null };
}

// Constant value
function c(constant: any): DynamicVariableRef {
  return { type: "CONS", variable: "", constant };
}

async function readFlow(name: string): Promise<any> {
  const url = new URL(`../flows/${name}`, import.meta.url);
  return JSON.parse(await readFile(url, "utf8"));
}

function nodeSpec(spec: any, id: string): any {
  return spec.nodes.find((node: any) => node.id == id);
}

// An example domain: a thermostat that reads the room temperature and turns
// a heater on

// Returns the next of the given readings
class FunReadTemperature extends FunctionExecutor {
  private readings: number[];

  constructor(readings: number[]) {
    super();
    this.readings = readings;
  }

  async internalExecute(): Promise<any> {
    return { celsius: this.readings.shift() };
  }

  getFunctionSpec(): FunctionType {
    return {
      name: "readTemperature",
      description: "Temperature of the room",
      inputs: [],
      outputs: [
        { name: "celsius", description: "Degrees Celsius", valueType: "number", source: c(null) },
      ],
    };
  }
}

// Records each call
class FunSetHeater extends FunctionExecutor {
  calls: boolean[] = [];

  async internalExecute(data: any): Promise<any> {
    this.calls.push(data.on);
    return {};
  }

  getFunctionSpec(): FunctionType {
    return {
      name: "setHeater",
      description: "Turns the heater on or off",
      inputs: [
        {
          name: "on",
          description: "true to turn it on",
          valueType: "boolean",
          required: true,
          source: c(null),
        },
      ],
      outputs: [],
    };
  }
}

class ThermostatNode extends FlowNode {
  async build(spec: FlowNodeSpec, canvas: FlowCanvas) {
    return new ThermostatNode(spec, canvas);
  }
}

// The domain is built per canvas, as its node builder needs one
function thermostat(readings: number[]) {
  const heater = new FunSetHeater();
  const domain = (canvas: FlowCanvasExecution): FlowDomain => ({
    name: "thermostat",
    nodeTypes: [new ThermostatNode({ type: "thermostat" }, canvas)],
    functions: [new FunReadTemperature(readings), heater],
  });
  return { domain, heater };
}

function below18(destinationNodeId: string, negated: boolean) {
  return {
    id: `read-${destinationNodeId}`,
    originNodeId: "read",
    originAnchor: "right",
    destinationNodeId,
    destinationAnchor: "left",
    conditions: { kind: "LEAF", a: v("room.celsius"), type: "<", b: c(18), negated },
  };
}

// Reads the temperature, then turns the heater on below 18 degrees
function thermostatFlow(): any {
  return {
    id: "thermostat",
    nodes: [
      {
        id: "read",
        type: "thermostat",
        isStart: true,
        executions: [
          { name: "readTemperature", inputs: [], outputs: [{ name: "celsius", source: v("room.celsius") }] },
        ],
      },
      {
        id: "heat",
        type: "thermostat",
        isEnd: true,
        executions: [{ name: "setHeater", inputs: [{ name: "on", source: c(true) }], outputs: [] }],
      },
      { id: "idle", type: "", isEnd: true },
    ],
    arrows: [below18("heat", false), below18("idle", true)],
  };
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

describe("FlowCanvasExecution domains", () => {
  it("registers the node types and functions of a domain, and runs a flow that uses them", async () => {
    const { domain, heater } = thermostat([15]);
    const build = vi.fn(domain);
    const canvas = new FlowCanvasExecution();
    canvas.registerDomain(build);
    expect(build).toHaveBeenCalledWith(canvas);

    await canvas.loadJson(thermostatFlow());
    expect(canvas.getNode("read")).toBeInstanceOf(ThermostatNode);
    expect(canvas.validate()).toEqual([]);

    // Reads 15 degrees, so it turns the heater on
    await canvas.execute();
    await canvas.execute();
    expect(canvas.model).toEqual({ room: { celsius: 15 } });
    expect(heater.calls).toEqual([true]);
    expect(canvas.getRunState()).toBe("finished");
  });

  it("registers a domain given as is", () => {
    const canvas = new FlowCanvasExecution();
    canvas.registerDomain({ name: "plain", functions: [new FunSetHeater()] });
    expect(canvas.getFunctionExecutor("setHeater")).toBeInstanceOf(FunSetHeater);
  });

  it.each<[string, (canvas: FlowCanvasExecution) => FlowDomain, string]>([
    ["has no name", () => ({ name: "" }), "A domain needs a name"],
    [
      "is already registered",
      () => ({ name: "core", functions: [new FunSetHeater()] }),
      "Domain core is already registered",
    ],
    [
      "has a function name already registered",
      () => ({ name: "clash", functions: [new FunSetHeater(), new FunIncrement()] }),
      "Function increment of domain clash is already registered",
    ],
    [
      "repeats a function name",
      () => ({ name: "clash", functions: [new FunSetHeater(), new FunSetHeater()] }),
      "Function setHeater of domain clash is already registered",
    ],
    [
      "has a node type already registered",
      (canvas) => ({
        name: "clash",
        nodeTypes: [new FlowNodeBasic({ type: "" }, canvas)],
        functions: [new FunSetHeater()],
      }),
      'Node type "" of domain clash is already registered',
    ],
  ])("refuses a domain that %s, registering nothing", (_label, domain, message) => {
    const canvas = new FlowCanvasExecution();
    const builders = { ...canvas.builders };
    expect(() => canvas.registerDomain(domain)).toThrow(message);
    expect(canvas.getFunctionExecutor("setHeater")).toBeUndefined();
    expect(canvas.builders).toEqual(builders);
    // The name stays free
    canvas.registerDomain({ name: "clash", functions: [new FunSetHeater()] });
    expect(canvas.getFunctionExecutor("setHeater")).toBeInstanceOf(FunSetHeater);
  });
});

describe("FlowCanvasExecution function catalog", () => {
  it("lists the functions with their domain and contract", () => {
    const canvas = new FlowCanvasExecution();
    canvas.registerDomain(thermostat([]).domain);
    // Functions registered on their own belong to no domain, also when they
    // replace one of a domain
    canvas.registerFunctionExecutor(new FunFail());
    canvas.registerFunctionExecutor(new FunIncrement());

    const catalog = canvas.getFunctionCatalog();
    expect(catalog.map((fun) => [fun.name, fun.domain])).toEqual([
      ["assign", "core"],
      ["getDate", "core"],
      ["getMillisFromStart", "core"],
      ["increment", null],
      ["sum", "core"],
      ["emit", "core"],
      ["readTemperature", "thermostat"],
      ["setHeater", "thermostat"],
      ["fail", null],
    ]);
    expect(catalog.find((fun) => fun.name == "setHeater")).toEqual({
      name: "setHeater",
      description: "Turns the heater on or off",
      domain: "thermostat",
      inputs: [
        {
          name: "on",
          description: "true to turn it on",
          valueType: "boolean",
          required: true,
          source: c(null),
        },
      ],
      outputs: [],
    });
    expect(catalog.find((fun) => fun.name == "emit")!.inputs[0]).toMatchObject({
      name: "name",
      valueType: "string",
      required: true,
    });

    // A copy: changing it doesn't change the next catalog
    catalog[0]!.name = "changed";
    catalog[0]!.inputs.length = 0;
    expect(canvas.getFunctionCatalog()[0]).toMatchObject({ name: "assign", inputs: [{ name: "in" }] });
  });
});

function problem(
  severity: "error" | "warning",
  code: FlowValidationCode,
  at: Partial<FlowValidationProblem> = {},
): FlowValidationProblem {
  return { severity, code, message: expect.any(String), ...at };
}

// "emit" with the given source for its required input "name", as the third
// function of "loop"
function withEmit(name: DynamicVariableRef | null) {
  return (spec: any) => {
    nodeSpec(spec, "loop").executions.push({
      name: "emit",
      inputs: name ? [{ name: "name", source: name }] : [],
      outputs: [],
    });
  };
}

function addEndNode(id: string) {
  return (spec: any) => {
    spec.nodes.push({ id, type: "", isEnd: true });
  };
}

function addArrow(originNodeId: string, destinationNodeId: string, kind = "onSuccess") {
  return (spec: any) => {
    spec.arrows.push({
      id: `${originNodeId}-${destinationNodeId}`,
      kind,
      originNodeId,
      originAnchor: "bottom",
      destinationNodeId,
      destinationAnchor: "top",
    });
  };
}

describe("FlowCanvasExecution validate", () => {
  it("finds no problems in the counter loop", async () => {
    const canvas = new FlowCanvasExecution();
    await canvas.loadJson(await readFlow("flow002.json"));
    expect(canvas.validate()).toEqual([]);
  });

  // Each case changes flow002 ("loop" runs increment then assign; "done" is
  // its end node)
  it.each<[string, ((spec: any) => void)[], FlowValidationProblem[]]>([
    ["no start node", [(spec) => (nodeSpec(spec, "loop").isStart = false)], [problem("error", "noStartNode")]],
    [
      "a node no arrow leads to",
      [addEndNode("orphan")],
      [problem("warning", "unreachableNode", { nodeId: "orphan" })],
    ],
    [
      "a node only the onSuccess arrow of an end node leads to",
      [addEndNode("after"), addArrow("done", "after")],
      [problem("warning", "unreachableNode", { nodeId: "after" })],
    ],
    ["an onError arrow as the only path to a node", [addEndNode("fallback"), addArrow("loop", "fallback", "onError")], []],
    [
      "a node that is not an end node and has no onSuccess arrows",
      [(spec) => (nodeSpec(spec, "done").isEnd = false)],
      [problem("warning", "deadEnd", { nodeId: "done" })],
    ],
    [
      "an unknown function",
      [(spec) => (nodeSpec(spec, "loop").executions[0].name = "incremnt")],
      [problem("error", "unknownFunction", { nodeId: "loop", executionIndex: 0 })],
    ],
    [
      "an unknown input",
      [(spec) => (nodeSpec(spec, "loop").executions[0].inputs[0].name = "inn")],
      [problem("error", "unknownInput", { nodeId: "loop", executionIndex: 0, connector: "inn" })],
    ],
    [
      "an unknown output",
      [(spec) => (nodeSpec(spec, "loop").executions[1].outputs[0].name = "result")],
      [problem("error", "unknownOutput", { nodeId: "loop", executionIndex: 1, connector: "result" })],
    ],
    [
      "a required input left out",
      [withEmit(null)],
      [problem("error", "missingInput", { nodeId: "loop", executionIndex: 2, connector: "name" })],
    ],
    [
      "a required input with a constant null",
      [withEmit(c(null))],
      [problem("error", "missingInput", { nodeId: "loop", executionIndex: 2, connector: "name" })],
    ],
    [
      "a required input with a variable without path",
      [withEmit(v(""))],
      [problem("error", "missingInput", { nodeId: "loop", executionIndex: 2, connector: "name" })],
    ],
    [
      "a constant of the wrong type",
      [withEmit(c(5))],
      [problem("error", "invalidInputType", { nodeId: "loop", executionIndex: 2, connector: "name" })],
    ],
    // The value of a variable is only known when the function runs
    ["a variable for a typed input", [withEmit(v("counter"))], []],
  ])("reports %s", async (_label, edits, expected) => {
    const spec = await readFlow("flow002.json");
    edits.forEach((edit) => edit(spec));
    const canvas = new FlowCanvasExecution();
    await canvas.loadJson(spec);
    expect(canvas.validate()).toEqual(expected);
  });

  it("says where each problem is in its message", async () => {
    const spec = await readFlow("flow002.json");
    nodeSpec(spec, "loop").executions[0].inputs[0].name = "inn";
    withEmit(c(5))(spec);
    const canvas = new FlowCanvasExecution();
    await canvas.loadJson(spec);
    expect(canvas.validate().map((found) => found.message)).toEqual([
      "Node loop, function 1 (increment): unknown input inn",
      "Node loop, function 3 (emit): the input name must be string, got number",
    ]);
  });

  it("leaves to the run the types of variables, where a wrong one fails the node", async () => {
    const spec = await readFlow("flow002.json");
    spec.model = { counter: "3" };
    const canvas = new FlowCanvasExecution();
    await canvas.loadJson(spec);
    expect(canvas.validate()).toEqual([]);

    await canvas.execute();
    expect(canvas.errors.map((error) => error.errorMessage)).toEqual([
      "Input in of increment must be number, got string",
    ]);
    expect(canvas.model).toEqual({ counter: "3" });
  });
});
