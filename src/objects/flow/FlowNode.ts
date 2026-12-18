import { IdGen } from "../IdGen.js";
import { FlowBox } from "./FlowBox.js";
import type { FlowCanvas } from "./FlowCanvas.js";

export interface FlowNodeSpec {
  // system assigned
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
}

export abstract class FlowNode extends FlowBox {
  id: string;
  name: string;
  type: string;

  constructor(spec: FlowNodeSpec, canvas: FlowCanvas) {
    super();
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
    this.recomputeAll();
  }

  abstract build(spec: FlowNodeSpec, canvas: FlowCanvas): Promise<FlowNode>;
}

export class FlowNodeBasic extends FlowNode {
  async build(spec: FlowNodeSpec, canvas: FlowCanvas) {
    return new FlowNodeBasic(spec, canvas);
  }
}
