import { IdGen } from "../IdGen.js";
import type { FlowArrowSpec } from "./FlowArrow.js";
import { FlowNodeBasic, type FlowNode, type FlowNodeSpec } from "./FlowNode.js";

export abstract class FlowCanvas {
  id: string;
  nodes: FlowNode[] = [];
  builders: { [key: string]: FlowNode } = {};

  constructor(id?: string) {
    this.id = id ?? IdGen.uuid();
    this.registerNodeType(new FlowNodeBasic({type: ""}, this));
  }

  async addNode(spec: FlowNodeSpec) {
    const builder = this.builders[spec.type];
    if (!builder) {
      throw new Error(`No node builder for ${spec.type}`);
    }
    const node = await builder.build(spec, this);
    this.nodes.push(node);
    return node;
  }

  async removeNode(id: string) {

  }

  registerNodeType(instance: FlowNode) {
    this.builders[instance.type] = instance;
  }

  async addArrow(spec: FlowArrowSpec) {
    //
  }

  async removeArrow(id: string) {
    //
  }
}

export class FlowCanvasBasic extends FlowCanvas {}
