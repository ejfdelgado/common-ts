import { evaluateCompositeCondition } from "../variables/dynamic-variable-tools.js";
import { FlowCanvas, type FlowCanvasSpec } from "./FlowCanvas.js";
import type { FlowNode } from "./FlowNode.js";
import type { FlowSerializable } from "./FlowSerializable.js";

export interface FlowNodeStatus {
  nodeId: string;
  // true once the node ran successfully; it then waits for an outgoing arrow
  // to evaluate true
  executed: boolean;
  // Failed attempts since the node was last activated. Once it reaches
  // FlowCanvasExecution.MAX_TRIES the node is dead: it stays in
  // currentNodeIds but is ignored until an arrow activates it again.
  retryCounter: number;
}

export interface FlowExecutionError {
  timestamp: number;
  nodeId: string;
  errorMessage: string;
}

export interface FlowCanvasExecutionSpec extends FlowCanvasSpec {
  time: number;
  currentNodeIds: FlowNodeStatus[];
  model: any;
  errors: FlowExecutionError[];
}

export class FlowCanvasExecution
  extends FlowCanvas
  implements FlowSerializable, FlowCanvasExecutionSpec
{
  // Failed attempts allowed before a node is considered dead
  static MAX_TRIES = 3;

  time: number = 0;
  currentNodeIds: FlowNodeStatus[] = [];
  // This model is the model that will help to evaluate the conditions
  model: any = {};
  errors: FlowExecutionError[] = [];
  // Guards against overlapping execute() calls (e.g. from a timer)
  private running = false;

  constructor(id?: string) {
    super(id);
  }

  override getJson(): FlowCanvasExecutionSpec {
    const original = super.getJson();
    return {
      ...original,
      time: this.time,
      currentNodeIds: this.currentNodeIds,
      model: this.model,
      errors: this.errors,
    };
  }

  // Starts a new run from the nodes marked isStart, and clears the errors
  async reset() {
    this.time = 0;
    this.errors = [];
    this.currentNodeIds = this.nodes
      .filter((node) => node.isStart)
      .map((node) => ({ nodeId: node.id, executed: false, retryCounter: 0 }));
  }

  isDead(status: FlowNodeStatus): boolean {
    const cls = this.constructor as typeof FlowCanvasExecution;
    return !status.executed && status.retryCounter >= cls.MAX_TRIES;
  }

  // One step of the flow. Call it repeatedly (e.g. from a timer or after the
  // model changes). A call made while the previous one is still running is
  // skipped.
  async execute() {
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      this.time = Date.now();
      // Drop statuses whose node was removed from the canvas
      this.currentNodeIds = this.currentNodeIds.filter((status) =>
        this.getNode(status.nodeId),
      );

      // 1. Run every pending node at the same time, one try each per step
      const pending = this.currentNodeIds.filter(
        (status) => !status.executed && !this.isDead(status),
      );
      await Promise.all(
        pending.map((status) =>
          this.runNode(this.getNode(status.nodeId)!, status),
        ),
      );

      // 2. Evaluate the outgoing arrows of the nodes that already ran
      // successfully. Pending, failed and dead nodes don't move on.
      const origins = new Set<string>();
      const destinations = new Set<string>();
      for (const status of this.currentNodeIds) {
        if (!status.executed) {
          continue;
        }
        const node = this.getNode(status.nodeId)!;
        for (const arrowId of node.getArrowsOrigin()) {
          const arrow = this.getArrow(arrowId);
          if (
            arrow &&
            evaluateCompositeCondition(arrow.conditions, this.model)
          ) {
            origins.add(arrow.originNodeId);
            destinations.add(arrow.destinationNodeId);
          }
        }
      }

      // 3. Leave the origins of the true arrows. This is done before
      // activating destinations, so a node that is both (a self-loop, or one
      // reached by another true arrow) ends up active instead of removed.
      this.currentNodeIds = this.currentNodeIds.filter(
        (status) => !origins.has(status.nodeId),
      );

      // 4. Activate the destinations; they run on the next step. This also
      // revives dead nodes.
      for (const nodeId of destinations) {
        const status = this.currentNodeIds.find((s) => s.nodeId == nodeId);
        if (status) {
          status.executed = false;
          status.retryCounter = 0;
        } else {
          this.currentNodeIds.push({
            nodeId,
            executed: false,
            retryCounter: 0,
          });
        }
      }
    } finally {
      this.running = false;
    }
  }

  // Never rejects, so Promise.all always waits for every node
  private async runNode(node: FlowNode, status: FlowNodeStatus) {
    try {
      await node.execute();
      status.executed = true;
    } catch (error) {
      status.retryCounter++;
      this.errors.push({
        timestamp: Date.now(),
        nodeId: node.id,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
