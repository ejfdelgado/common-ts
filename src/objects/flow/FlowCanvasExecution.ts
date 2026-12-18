import { FlowCanvas } from "./FlowCanvas";

export interface FlowNodeStatus {
    nodeId: string;
    executed: boolean;
}

export class FlowCanvasExecution extends FlowCanvas {
  time: number = 0;
  currentNodeIds: FlowNodeStatus[] = [];
  // This model is the model that will help to evaluate the conditions
  model: any = {};

  constructor(id?: string) {
    super(id);
  }

  async reset() {
    // currentNodeIds must be those nodes
    // with isStart equal to true
    // initially set FlowNodeStatus.executed to false
  }

  async execute() {
    this.time = Date.now();
    // Iterate all nodes in the currentNodeIds
    // call the execute() function on each node if FlowNodeStatus.executed is false, use Promise.all() in order to launch all nodes at the same time.
    // sets the FlowNodeStatus.executed to true to avoid call it again.
    // Evaluate all the outgoing arrows to know if they are true. Use FlowCanvasExecution.model to evaluate conditions.
    // For all the nodes that the previous arrows results true:
    // 1. If they are already on the list currentNodeIds, just set FlowNodeStatus.executed to false.
    // 2. If they are not in the list currentNodeIds, add them to the list.
    // For all the outgoing arrows that results true, must remove the node where the arrow is originated from.
  }
}
