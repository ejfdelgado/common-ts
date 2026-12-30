import type {
  FunctionExecutor,
  FunctionType,
} from "../variables/functions/FunctionType.js";
import { FunAssign } from "../variables/functions/miscelaneous/FunAssign.js";
import { FunEmit } from "../variables/functions/miscelaneous/FunEmit.js";
import { FunGetDate } from "../variables/functions/miscelaneous/FunGetDate.js";
import { FunGetMillisFromStart } from "../variables/functions/miscelaneous/FunGetMillisFromStart.js";
import { FunIncrement } from "../variables/functions/miscelaneous/FunIncrement.js";
import { FunSum } from "../variables/functions/miscelaneous/FunSum.js";
import type { FlowCanvasExecution } from "./FlowCanvasExecution.js";
import type { FlowNode } from "./FlowNode.js";

// The node types and functions of one domain (e.g. approvals, IoT),
// registered on a canvas in one call with registerDomain
export interface FlowDomain {
  // Unique on a canvas; shown in the function catalog
  name: string;
  // Builders of the node types, as registerNodeType takes them
  nodeTypes?: FlowNode[];
  functions?: FunctionExecutor[];
}

// What registerDomain takes: a domain, or a function that builds it for a
// canvas, for domains whose node types or functions need the canvas (a node
// builder is built with one, and e.g. FunEmit emits on it)
export type FlowDomainSource =
  | FlowDomain
  | ((canvas: FlowCanvasExecution) => FlowDomain);

// A function as an editor offers it: a copy of its spec, and the domain it
// was registered with, or null if it was registered on its own with
// registerFunctionExecutor
export interface FlowCatalogFunction extends FunctionType {
  domain: string | null;
}

export const FLOW_CORE_DOMAIN = "core";

// The built-in functions, registered on every canvas
export function coreDomain(canvas: FlowCanvasExecution): FlowDomain {
  return {
    name: FLOW_CORE_DOMAIN,
    functions: [
      new FunAssign(),
      new FunGetDate(),
      new FunGetMillisFromStart(),
      new FunIncrement(),
      new FunSum(),
      new FunEmit(canvas),
    ],
  };
}
