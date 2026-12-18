import { evaluateCompositeCondition } from "../variables/dynamic-variable-tools.js";
import type { FunctionExecutor } from "../variables/functions/FunctionType.js";
import { FunAssign } from "../variables/functions/miscelaneous/FunAssign.js";
import { FunEmit } from "../variables/functions/miscelaneous/FunEmit.js";
import { FunGetDate } from "../variables/functions/miscelaneous/FunGetDate.js";
import { FunIncrement } from "../variables/functions/miscelaneous/FunIncrement.js";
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
  // Index in the node's executions of the next function to run. After a
  // failed try it points to the function that failed, so the next try
  // continues from there instead of running again the ones that succeeded.
  // Back to 0 when the node finishes or an arrow activates it. A saved status
  // without it loads as 0.
  nextExecution: number;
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

export interface FlowEmitter {
  emit(name: string, data: any): void;
}

// Receives the data of an event and its name. It may be async: it is not
// awaited, and a rejection is only logged.
export type FlowEventListener = (data: any, name: string) => void | Promise<void>;

// What loadJson accepts: the run state is optional, so a plain FlowCanvasSpec
// (a flow that never ran) loads too
export type FlowCanvasExecutionLoadSpec = FlowCanvasSpec &
  Partial<Omit<FlowCanvasExecutionSpec, keyof FlowCanvasSpec>>;

export class FlowCanvasExecution
  extends FlowCanvas
  implements FlowSerializable, FlowCanvasExecutionSpec, FlowEmitter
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
  functionExecutors: { [key: string]: FunctionExecutor } = {};
  // Listeners by event name. Not part of the saved state.
  private listeners = new Map<string, Set<FlowEventListener>>();

  constructor(id?: string) {
    super(id);
    // Built in functions
    this.registerFunctionExecutor(new FunAssign());
    this.registerFunctionExecutor(new FunGetDate());
    this.registerFunctionExecutor(new FunIncrement());
    this.registerFunctionExecutor(new FunEmit(this));
  }

  registerFunctionExecutor(fun: FunctionExecutor) {
    const spec = fun.getFunctionSpec();
    this.functionExecutors[spec.name] = fun;
  }

  // Copies the run state, so the snapshot doesn't change as execute() runs.
  // The model must be plain data (no functions or class instances).
  override getJson(): FlowCanvasExecutionSpec {
    const original = super.getJson();
    return {
      ...original,
      time: this.time,
      currentNodeIds: structuredClone(this.currentNodeIds),
      model: structuredClone(this.model),
      errors: structuredClone(this.errors),
    };
  }

  // Replaces the canvas and its run state. Node types must already be
  // registered. A spec without currentNodeIds starts from the isStart nodes,
  // as after reset(); missing time, model and errors get their defaults.
  // If the canvas fails to load or a status is invalid, everything is
  // restored as it was and the error is rethrown. It can't be called while
  // execute() runs, and execute() calls made while it loads are skipped.
  override async loadJson(spec: FlowCanvasExecutionLoadSpec): Promise<void> {
    if (this.running) {
      throw new Error("Cannot load while execute() is running");
    }
    const previous = {
      id: this.id,
      nodes: this.nodes,
      arrows: this.arrows,
      time: this.time,
      currentNodeIds: this.currentNodeIds,
      model: this.model,
      errors: this.errors,
    };
    this.running = true;
    try {
      await super.loadJson(spec);
      this.currentNodeIds =
        spec.currentNodeIds === undefined
          ? this.startStatuses()
          : this.parseStatuses(spec.currentNodeIds);
      this.time = typeof spec.time == "number" ? spec.time : 0;
      this.model = structuredClone(spec.model ?? {});
      this.errors = structuredClone(spec.errors ?? []);
    } catch (error) {
      Object.assign(this, previous);
      throw error;
    } finally {
      this.running = false;
    }
  }

  // Copies of the saved statuses. Throws if one points to a node that isn't
  // on the canvas, appears twice, or has invalid fields. nextExecution
  // defaults to 0 and can't be past the end of the node's executions.
  private parseStatuses(list: FlowNodeStatus[]): FlowNodeStatus[] {
    if (!Array.isArray(list)) {
      throw new Error("currentNodeIds must be a list");
    }
    const seen = new Set<string>();
    return list.map((item) => {
      const {
        nodeId,
        executed,
        retryCounter,
        nextExecution = 0,
      } = (item ?? {}) as Partial<FlowNodeStatus>;
      const node = typeof nodeId == "string" ? this.getNode(nodeId) : undefined;
      if (!node) {
        throw new Error(`Status for missing node ${nodeId}`);
      }
      if (seen.has(node.id)) {
        throw new Error(`Duplicate status for node ${node.id}`);
      }
      if (
        typeof executed != "boolean" ||
        !Number.isInteger(retryCounter) ||
        retryCounter! < 0 ||
        !Number.isInteger(nextExecution) ||
        nextExecution < 0 ||
        nextExecution > node.executions.length
      ) {
        throw new Error(`Invalid status for node ${node.id}`);
      }
      seen.add(node.id);
      return {
        nodeId: node.id,
        executed,
        retryCounter: retryCounter!,
        nextExecution,
      };
    });
  }

  private startStatuses(): FlowNodeStatus[] {
    return this.nodes
      .filter((node) => node.isStart)
      .map((node) => FlowCanvasExecution.activeStatus(node.id));
  }

  // Status of a node that was just activated: it runs on the next step,
  // from its first function
  private static activeStatus(nodeId: string): FlowNodeStatus {
    return { nodeId, executed: false, retryCounter: 0, nextExecution: 0 };
  }

  // Starts a new run from the nodes marked isStart, and clears the errors
  async reset() {
    this.time = 0;
    this.errors = [];
    this.currentNodeIds = this.startStatuses();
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

      // 4. Activate the destinations; they run on the next step, from their
      // first function. This also revives dead nodes, and restarts a node
      // whose last try failed partway.
      for (const nodeId of destinations) {
        const index = this.currentNodeIds.findIndex((s) => s.nodeId == nodeId);
        const status = FlowCanvasExecution.activeStatus(nodeId);
        if (index >= 0) {
          this.currentNodeIds[index] = status;
        } else {
          this.currentNodeIds.push(status);
        }
      }
    } finally {
      this.running = false;
    }
  }

  // Never rejects, so Promise.all always waits for every node
  private async runNode(node: FlowNode, status: FlowNodeStatus) {
    try {
      await this.executeNode(node, status);
      status.executed = true;
      status.nextExecution = 0;
    } catch (error) {
      // status.nextExecution stays at the function that failed
      status.retryCounter++;
      this.errors.push({
        timestamp: Date.now(),
        nodeId: node.id,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // Runs the functions of the node one after the other, starting at
  // status.nextExecution, so each one sees what the previous ones wrote in
  // the model and a retry doesn't run again the ones that already succeeded.
  // status.nextExecution moves past each function that succeeds. Throws on
  // the first function that fails or has no registered executor; runNode
  // records it as a failed try.
  private async executeNode(
    node: FlowNode,
    status: FlowNodeStatus,
  ): Promise<void> {
    const executions = node.executions;
    for (let i = status.nextExecution; i < executions.length; i++) {
      const element = executions[i]!;
      const executor = this.getFunctionExecutor(element.name);
      if (!executor) {
        throw new Error(`No executor with name ${element.name}`);
      }
      await executor.execute(element, this.model);
      status.nextExecution = i + 1;
    }
  }

  // Own keys only, so names like "toString" don't match Object methods
  getFunctionExecutor(name: string): FunctionExecutor | undefined {
    return Object.prototype.hasOwnProperty.call(this.functionExecutors, name)
      ? this.functionExecutors[name]
      : undefined;
  }

  // Calls listener each time the event name is emitted, e.g. by the "emit"
  // function of a node. Returns a function that unsubscribes it. Subscribing
  // the same listener twice to the same name has no effect.
  subscribe(name: string, listener: FlowEventListener): () => void {
    let set = this.listeners.get(name);
    if (!set) {
      set = new Set();
      this.listeners.set(name, set);
    }
    set.add(listener);
    return () => {
      this.unsubscribe(name, listener);
    };
  }

  // Returns false if the listener was not subscribed to name
  unsubscribe(name: string, listener: FlowEventListener): boolean {
    const set = this.listeners.get(name);
    if (!set || !set.delete(listener)) {
      return false;
    }
    if (set.size == 0) {
      this.listeners.delete(name);
    }
    return true;
  }

  // Calls the listeners of name in the order they subscribed, each with its
  // own copy of data, which must be plain data. A listener that throws or
  // rejects is logged and doesn't stop the others or fail the node: a failed
  // node would emit again on its retry, and the listeners before it would
  // get the event twice.
  emit(name: string, data: any): void {
    const set = this.listeners.get(name);
    if (!set) {
      return;
    }
    // A copy, so listeners that subscribe or unsubscribe while being notified
    // don't change who gets this event
    for (const listener of [...set]) {
      try {
        const result = listener(structuredClone(data), name);
        if (result instanceof Promise) {
          result.catch((error) => this.logListenerError(name, error));
        }
      } catch (error) {
        this.logListenerError(name, error);
      }
    }
  }

  private logListenerError(name: string, error: unknown) {
    console.error(`Listener of event ${name} failed`, error);
  }
}
