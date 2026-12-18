import { IdGen } from "../IdGen.js";
import type { FunctionType } from "../variables/functions/FunctionType.js";
import { FlowBox } from "./FlowBox.js";
import type { FlowCanvas } from "./FlowCanvas.js";
import type { FlowSerializable } from "./FlowSerializable.js";

export interface FlowNodeSpec {
  // provided or system assigned
  id?: string;
  // user defined name
  name?: string;
  // help allow how to build the node
  type: string;
  // Upper Left Corner
  x?: number;
  y?: number;
  // Dimensions
  width?: number;
  height?: number;
  isStart?: boolean;
  // The run ends here: once the node ran, its outgoing arrows are ignored
  isEnd?: boolean;
  // Functions the node runs, in order, each time it is executed
  executions?: FunctionType[];
  // Connected arrows are not part of the spec: FlowCanvas.addArrow
  // registers them on both nodes, so they are rebuilt from the arrows list.
}

export abstract class FlowNode
  extends FlowBox
  implements FlowNodeSpec, FlowSerializable
{
  id: string;
  name: string;
  type: string;
  arrowsOrigin: string[] = [];
  arrowsDestination: string[] = [];
  isStart: boolean = false;
  isEnd: boolean = false;
  canvas: FlowCanvas;
  // The function the task is in charge of
  executions: FunctionType[] = [];

  constructor(spec: FlowNodeSpec, canvas: FlowCanvas) {
    super();
    this.canvas = canvas;
    this.id = spec.id ?? IdGen.uuid();
    this.name = spec.name ?? `Node ${this.id}`;
    this.type = spec.type ?? "";
    // Box
    if (typeof spec.x == "number") {
      this.x = spec.x;
    }
    if (typeof spec.y == "number") {
      this.y = spec.y;
    }
    if (typeof spec.width == "number") {
      this.width = spec.width;
    }
    if (typeof spec.height == "number") {
      this.height = spec.height;
    }
    if (!!spec.isStart) {
      this.isStart = true;
    }
    if (!!spec.isEnd) {
      this.isEnd = true;
    }
    // Copied, so the node never shares its functions with a spec
    if (Array.isArray(spec.executions)) {
      this.executions = structuredClone(spec.executions);
    }
    this.recomputeAll();
  }

  getJson(): FlowNodeSpec {
    return {
      id: this.id,
      name: this.name,
      type: this.type,
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height,
      isStart: this.isStart,
      isEnd: this.isEnd,
      executions: structuredClone(this.executions),
    };
  }

  abstract build(spec: FlowNodeSpec, canvas: FlowCanvas): Promise<FlowNode>;

  addArrowAsOrigin(id: string) {
    const index = this.arrowsOrigin.indexOf(id);
    if (index < 0) {
      this.arrowsOrigin.push(id);
    }
  }

  removeArrowOrigin(id: string) {
    const index = this.arrowsOrigin.indexOf(id);
    if (index >= 0) {
      this.arrowsOrigin.splice(index, 1);
    }
  }

  getArrowsOrigin() {
    return [...this.arrowsOrigin];
  }

  addArrowAsDestination(id: string) {
    const index = this.arrowsDestination.indexOf(id);
    if (index < 0) {
      this.arrowsDestination.push(id);
    }
  }

  removeArrowDestination(id: string) {
    const index = this.arrowsDestination.indexOf(id);
    if (index >= 0) {
      this.arrowsDestination.splice(index, 1);
    }
  }

  getArrowsDestination() {
    return [...this.arrowsDestination];
  }
}

export class FlowNodeBasic extends FlowNode {
  async build(spec: FlowNodeSpec, canvas: FlowCanvas) {
    return new FlowNodeBasic(spec, canvas);
  }
}
