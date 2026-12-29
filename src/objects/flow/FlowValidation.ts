import {
  hasValue,
  matchesValueType,
  valueTypeOf,
  type FunctionType,
} from "../variables/functions/FunctionType.js";
import type {
  CompositeConditionDataType,
  DynamicVariableRef,
} from "../variables/types/DynamicVariables.js";
import type { FlowCanvasExecution } from "./FlowCanvasExecution.js";
import type { FlowNode } from "./FlowNode.js";

// error: the run will fail or can't start. warning: the run works, but
// probably not as meant.
export type FlowValidationSeverity = "error" | "warning";

export type FlowValidationCode =
  // error: no node is marked isStart
  | "noStartNode"
  // warning: no path of arrows leads to the node from a start node
  | "unreachableNode"
  // warning: the node is not an end node and has no onSuccess arrows, so a
  // run that reaches it gets stuck
  | "deadEnd"
  // error: no registered function has the name of a node's execution, or of a
  // function used as a value (FUN) in an input or in an arrow's conditions
  | "unknownFunction"
  // error: the function has no input or output with that name
  | "unknownInput"
  | "unknownOutput"
  // error: a required input without default has no value: it is missing,
  // a constant null, or a variable without path
  | "missingInput"
  // error: a constant input doesn't match the valueType of the input.
  // Variables and functions are only checked when the function runs.
  | "invalidInputType"
  // error: a function used as a value (FUN) has no outputs to take it from
  | "noOutput";

export interface FlowValidationProblem {
  severity: FlowValidationSeverity;
  code: FlowValidationCode;
  message: string;
  // The node, or the arrow, that has the problem
  nodeId?: string;
  arrowId?: string;
  // Position of the function in the node's executions
  executionIndex?: number;
  // Name of the input or output. When an input is a function, a problem of
  // that function names its own input or output; the message tells where it is.
  connector?: string;
}

const SEVERITY: { [code in FlowValidationCode]: FlowValidationSeverity } = {
  noStartNode: "error",
  unreachableNode: "warning",
  deadEnd: "warning",
  unknownFunction: "error",
  unknownInput: "error",
  unknownOutput: "error",
  missingInput: "error",
  invalidInputType: "error",
  noOutput: "error",
};

type ProblemPlace = Omit<FlowValidationProblem, "severity" | "code" | "message">;

// The problems of the flow on the canvas, before running it: first the ones
// of the whole flow, then the ones of each node, in the order of the nodes,
// and then the ones of each arrow, in the order of the arrows
export function validateFlow(canvas: FlowCanvasExecution): FlowValidationProblem[] {
  const problems: FlowValidationProblem[] = [];
  const add = (
    code: FlowValidationCode,
    message: string,
    at: ProblemPlace = {},
  ) => {
    problems.push({ severity: SEVERITY[code], code, message, ...at });
  };

  // Checks a function and the functions in its inputs. where starts the
  // messages. asValue: it is used as a value, so it needs an output.
  const checkFunction = (
    func: FunctionType | undefined,
    where: string,
    place: ProblemPlace,
    asValue: boolean,
  ) => {
    const name = func?.name;
    const executor = typeof name == "string" ? canvas.getFunctionExecutor(name) : undefined;
    if (!func || !executor) {
      add("unknownFunction", `${where}: no function is registered with the name ${name}`, place);
      return;
    }
    const spec = executor.getFunctionSpec();
    const wiredInputs = func.inputs ?? [];
    const wiredOutputs = func.outputs ?? [];
    const at = (connector: string) => ({ ...place, connector });

    if (asValue && executor.valueOutput(func) === undefined) {
      add("noOutput", `${where} (${name}): it has no outputs, so it can't be used as a value`, place);
    }
    for (const wired of wiredInputs) {
      if (!spec.inputs.some((input) => input.name == wired?.name)) {
        add("unknownInput", `${where} (${name}): unknown input ${wired?.name}`, at(wired?.name));
      }
    }
    for (const wired of wiredOutputs) {
      if (!spec.outputs.some((output) => output.name == wired?.name)) {
        add("unknownOutput", `${where} (${name}): unknown output ${wired?.name}`, at(wired?.name));
      }
    }
    for (const input of spec.inputs) {
      const source = wiredInputs.find((wired) => wired?.name == input.name)?.source;
      if (source?.type == "FUN") {
        checkFunction(source.func, `${where} (${name}), input ${input.name}`, at(input.name), true);
      } else if (!isWired(source)) {
        if (input.required && !hasValue(input.defaultValue)) {
          add("missingInput", `${where} (${name}): the input ${input.name} needs a value`, at(input.name));
        }
      } else if (source!.type == "CONS" && !matchesValueType(input.valueType, source!.constant)) {
        add(
          "invalidInputType",
          `${where} (${name}): the input ${input.name} must be ${input.valueType}, got ${valueTypeOf(source!.constant)}`,
          at(input.name),
        );
      }
    }
  };

  const starts = canvas.nodes.filter((node) => node.isStart);
  if (starts.length == 0) {
    add("noStartNode", "No node is marked isStart, so a run has nowhere to begin");
  }
  const reached = reachableNodeIds(canvas, starts);

  for (const node of canvas.nodes) {
    const nodeId = node.id;
    // Without start nodes every node is unreachable: noStartNode says it all
    if (starts.length > 0 && !reached.has(nodeId)) {
      add("unreachableNode", `Node ${nodeId} can't be reached from a start node`, { nodeId });
    }
    if (!node.isEnd && !hasArrows(canvas, node, "onSuccess")) {
      add(
        "deadEnd",
        `Node ${nodeId} is not an end node and has no onSuccess arrows, so a run that reaches it gets stuck`,
        { nodeId },
      );
    }
    (node.executions ?? []).forEach((execution, executionIndex) => {
      const where = `Node ${nodeId}, function ${executionIndex + 1}`;
      checkFunction(execution, where, { nodeId, executionIndex }, false);
    });
  }

  for (const arrow of canvas.arrows) {
    for (const ref of conditionRefs(arrow.conditions)) {
      if (ref?.type == "FUN") {
        checkFunction(ref.func, `Arrow ${arrow.id}`, { arrowId: arrow.id }, true);
      }
    }
  }
  return problems;
}

// Both sides of every comparison of the conditions
function conditionRefs(node: CompositeConditionDataType | undefined): DynamicVariableRef[] {
  if (node?.kind == "GROUP") {
    return (node.list ?? []).flatMap(conditionRefs);
  }
  return node?.kind == "LEAF" ? [node.a, node.b] : [];
}

// A source that is not a FUN gives a value: a constant other than null, or a
// variable with a path (whose value is only known when the function runs)
function isWired(source: DynamicVariableRef | undefined): boolean {
  if (!source) {
    return false;
  }
  return source.type == "CONS" ? hasValue(source.constant) : !!source.variable;
}

function hasArrows(
  canvas: FlowCanvasExecution,
  node: FlowNode,
  kind: "onSuccess" | "onError",
): boolean {
  return node.getArrowsOrigin().some((arrowId) => canvas.getArrow(arrowId)?.kind == kind);
}

// Ids of the nodes a run can reach from the start nodes, following the
// arrows as the engine does: an end node only moves on by its onError arrows
function reachableNodeIds(canvas: FlowCanvasExecution, starts: FlowNode[]): Set<string> {
  const reached = new Set<string>();
  const queue = starts.map((node) => node.id);
  while (queue.length > 0) {
    const nodeId = queue.shift()!;
    const node = canvas.getNode(nodeId);
    if (!node || reached.has(nodeId)) {
      continue;
    }
    reached.add(nodeId);
    for (const arrowId of node.getArrowsOrigin()) {
      const arrow = canvas.getArrow(arrowId);
      if (arrow && !(node.isEnd && arrow.kind == "onSuccess")) {
        queue.push(arrow.destinationNodeId);
      }
    }
  }
  return reached;
}
