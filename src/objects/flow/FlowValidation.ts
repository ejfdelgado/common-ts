import {
  hasValue,
  matchesValueType,
  valueTypeOf,
} from "../variables/functions/FunctionType.js";
import type { DynamicVariableRef } from "../variables/types/DynamicVariables.js";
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
  // error: no registered function has the name of a node's execution
  | "unknownFunction"
  // error: the function has no input or output with that name
  | "unknownInput"
  | "unknownOutput"
  // error: a required input without default has no value: it is missing,
  // a constant null, or a variable without path
  | "missingInput"
  // error: a constant input doesn't match the valueType of the input.
  // Variables are only checked when the function runs.
  | "invalidInputType";

export interface FlowValidationProblem {
  severity: FlowValidationSeverity;
  code: FlowValidationCode;
  message: string;
  nodeId?: string;
  // Position of the function in the node's executions
  executionIndex?: number;
  // Name of the input or output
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
};

// The problems of the flow on the canvas, before running it: first the ones
// of the whole flow, then the ones of each node, in the order of the nodes
export function validateFlow(canvas: FlowCanvasExecution): FlowValidationProblem[] {
  const problems: FlowValidationProblem[] = [];
  const add = (
    code: FlowValidationCode,
    message: string,
    at: Omit<FlowValidationProblem, "severity" | "code" | "message"> = {},
  ) => {
    problems.push({ severity: SEVERITY[code], code, message, ...at });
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
      const name = execution?.name;
      const executor = typeof name == "string" ? canvas.getFunctionExecutor(name) : undefined;
      if (!executor) {
        add("unknownFunction", `${where}: no function is registered with the name ${name}`, {
          nodeId,
          executionIndex,
        });
        return;
      }
      const spec = executor.getFunctionSpec();
      const wiredInputs = execution.inputs ?? [];
      const wiredOutputs = execution.outputs ?? [];
      const at = (connector: string) => ({ nodeId, executionIndex, connector });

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
        if (!isWired(source)) {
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
    });
  }
  return problems;
}

// A source gives a value: a constant other than null, or a variable with a
// path (whose value is only known when the function runs)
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
