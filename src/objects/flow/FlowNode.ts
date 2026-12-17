import { IdGen } from "../IdGen.js";
import type { FlowCanvas } from "./FlowCanvas.js";

export interface FlowNodeSpec {
  // system assigned
  id?: string;
  // user defined name
  name?: string;
  // help allow how to build the node
  type: string;
}

export abstract class FlowNode {
  id: string;
  name: string;
  type: string;

  constructor(spec: FlowNodeSpec, canvas: FlowCanvas) {
    this.id = spec.id ?? IdGen.uuid();
    this.name = spec.name ?? `Node ${this.id}`;
    this.type = spec.type ?? "";
  }

  abstract build(spec: FlowNodeSpec, canvas: FlowCanvas): Promise<FlowNode>;
}

export class FlowNodeBasic extends FlowNode {
  async build(spec: FlowNodeSpec, canvas: FlowCanvas) {
    return new FlowNodeBasic(spec, canvas);
  }
}
