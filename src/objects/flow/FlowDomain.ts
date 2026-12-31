import { FunAssign } from "../variables/functions/miscelaneous/FunAssign.js";
import { FunEmit } from "../variables/functions/miscelaneous/FunEmit.js";
import { FunGetDate } from "../variables/functions/miscelaneous/FunGetDate.js";
import { FunGetMillisFromStart } from "../variables/functions/miscelaneous/FunGetMillisFromStart.js";
import { FunIncrement } from "../variables/functions/miscelaneous/FunIncrement.js";
import { FunSleep } from "../variables/functions/miscelaneous/FunSleep.js";
import { FunSum } from "../variables/functions/miscelaneous/FunSum.js";
import type { FlowCanvasExecution } from "./FlowCanvasExecution.js";
import type { FlowDomain } from "./types.js";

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
      new FunSleep(),
      new FunSum(),
      new FunEmit(canvas),
    ],
  };
}
