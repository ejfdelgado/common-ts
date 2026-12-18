import { IdGen } from "../IdGen.js";
import {
  FLOW_ARROW_KINDS,
  FlowArrowBasic,
  type FlowArrow,
  type FlowArrowSpec,
} from "./FlowArrow.js";
import { FLOW_ANCHOR_SIDES } from "./FlowBox.js";
import { FlowNodeBasic, type FlowNode, type FlowNodeSpec } from "./FlowNode.js";
import type { FlowSerializable } from "./FlowSerializable.js";

export interface FlowCanvasSpec {
  id: string;
  nodes: FlowNodeSpec[];
  arrows: FlowArrowSpec[];
}

export abstract class FlowCanvas implements FlowSerializable {
  id: string;
  nodes: FlowNode[] = [];
  arrows: FlowArrow[] = [];
  builders: { [key: string]: FlowNode } = {};

  constructor(id?: string) {
    this.id = id ?? IdGen.uuid();
    this.registerNodeType(new FlowNodeBasic({ type: "" }, this));
  }

  async addNode(spec: FlowNodeSpec) {
    const builder = this.builders[spec.type];
    if (!builder) {
      throw new Error(`No node builder for ${spec.type}`);
    }
    if (spec.id !== undefined && this.getNode(spec.id)) {
      throw new Error(`Node ${spec.id} already exists`);
    }
    const node = await builder.build(spec, this);
    // A custom builder may assign its own id, so check the built node too
    if (this.getNode(node.id)) {
      throw new Error(`Node ${node.id} already exists`);
    }
    this.nodes.push(node);
    return node;
  }

  // Removes the node and every arrow going in or out of it, so no arrow is
  // left pointing at a missing node. Returns the removed node, or null if
  // no node has that id.
  async removeNode(id: string): Promise<FlowNode | null> {
    const index = this.nodes.findIndex((node) => node.id == id);
    if (index < 0) {
      return null;
    }
    const node = this.nodes[index]!;
    const arrowIds = new Set([
      ...node.getArrowsOrigin(),
      ...node.getArrowsDestination(),
    ]);
    for (const arrowId of arrowIds) {
      await this.removeArrow(arrowId);
    }
    this.nodes.splice(index, 1);
    return node;
  }

  getNode(id: string): FlowNode | undefined {
    return this.nodes.find((node) => node.id == id);
  }

  registerNodeType(instance: FlowNode) {
    this.builders[instance.type] = instance;
  }

  // Override to create a custom FlowArrow subclass
  protected buildArrow(spec: FlowArrowSpec): FlowArrow {
    return new FlowArrowBasic(spec);
  }

  // Creates the arrow and registers it on both ends.
  // Throws if either node is missing, an anchor is not a valid side, or the
  // arrow id is already used.
  async addArrow(spec: FlowArrowSpec): Promise<FlowArrow> {
    const origin = this.getNode(spec.originNodeId);
    if (!origin) {
      throw new Error(`No origin node ${spec.originNodeId}`);
    }
    const destination = this.getNode(spec.destinationNodeId);
    if (!destination) {
      throw new Error(`No destination node ${spec.destinationNodeId}`);
    }
    // Specs loaded from JSON bypass the type check, so validate at runtime
    if (!FLOW_ANCHOR_SIDES.includes(spec.originAnchor)) {
      throw new Error(`Invalid origin anchor ${spec.originAnchor}`);
    }
    if (!FLOW_ANCHOR_SIDES.includes(spec.destinationAnchor)) {
      throw new Error(`Invalid destination anchor ${spec.destinationAnchor}`);
    }
    if (spec.kind !== undefined && !FLOW_ARROW_KINDS.includes(spec.kind)) {
      throw new Error(`Invalid arrow kind ${spec.kind}`);
    }
    if (spec.id !== undefined && this.getArrow(spec.id)) {
      throw new Error(`Arrow ${spec.id} already exists`);
    }
    const arrow = this.buildArrow(spec);
    this.arrows.push(arrow);
    origin.addArrowAsOrigin(arrow.id);
    destination.addArrowAsDestination(arrow.id);
    return arrow;
  }

  // Removes the arrow and unregisters it from both ends.
  // Returns the removed arrow, or null if no arrow has that id.
  async removeArrow(id: string): Promise<FlowArrow | null> {
    const index = this.arrows.findIndex((arrow) => arrow.id == id);
    if (index < 0) {
      return null;
    }
    const arrow = this.arrows[index]!;
    this.arrows.splice(index, 1);
    this.getNode(arrow.originNodeId)?.removeArrowOrigin(arrow.id);
    this.getNode(arrow.destinationNodeId)?.removeArrowDestination(arrow.id);
    return arrow;
  }

  getArrow(id: string): FlowArrow | undefined {
    return this.arrows.find((arrow) => arrow.id == id);
  }

  getJson(): FlowCanvasSpec {
    return {
      id: this.id,
      nodes: this.nodes.map((el) => el.getJson()),
      arrows: this.arrows.map((el) => el.getJson()),
    };
  }

  // Replaces the canvas content with the given spec. Node types must already
  // be registered with registerNodeType. Nodes are added before arrows, and
  // both go through addNode/addArrow, so loaded data gets the same checks as
  // edits. If anything fails, the previous content is restored and the error
  // is rethrown.
  async loadJson(spec: FlowCanvasSpec): Promise<void> {
    const previous = { id: this.id, nodes: this.nodes, arrows: this.arrows };
    this.id = spec.id ?? this.id;
    this.nodes = [];
    this.arrows = [];
    try {
      for (const node of spec.nodes ?? []) {
        await this.addNode(node);
      }
      for (const arrow of spec.arrows ?? []) {
        await this.addArrow(arrow);
      }
    } catch (error) {
      this.id = previous.id;
      this.nodes = previous.nodes;
      this.arrows = previous.arrows;
      throw error;
    }
  }
}

export class FlowCanvasBasic extends FlowCanvas {}
