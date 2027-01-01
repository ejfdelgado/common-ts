import type {
  FunctionExecutor,
  FunctionType,
} from "../variables/functions/FunctionType.js";
import type { CompositeConditionDataType } from "../variables/types/DynamicVariables.js";
import type { FlowCanvasExecution } from "./FlowCanvasExecution.js";
import type { FlowNode } from "./FlowNode.js";

// The types of the flow module. Imports here must be "import type": the files
// below import this one, so anything else would be a circular import.

// ---- Serialization ----

export interface FlowSerializable {
  getJson(): any;
}

// ---- Boxes ----

export interface Point2D {
  x: number;
  y: number;
}

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

// Side of the box where an anchor lives. Arrows attach to a (box, side) pair.
export type FlowAnchorSide = "left" | "top" | "right" | "bottom";

export interface FlowAnchor extends Point2D {
  side: FlowAnchorSide;
  // Unit vector pointing out of the box; arrows leave/enter along it
  normal: Point2D;
}

// The 8 resize handles, in the same order as FlowBox.controls:
// 4 corners clockwise from the upper left, then the 4 side midpoints.
export type FlowControlId =
  | "top-left"
  | "top-right"
  | "bottom-right"
  | "bottom-left"
  | "left"
  | "top"
  | "right"
  | "bottom";

// ---- Arrows ----

// When the run can follow an arrow, if its conditions are true:
// - onSuccess: once its origin ran all its functions
// - onError: once its origin died, after FlowCanvasExecution.MAX_TRIES failed
//   tries, e.g. to go to a fallback node
export type FlowArrowKind = "onSuccess" | "onError";

export interface FlowArrowSpec {
  // provided or system assigned
  id?: string;
  // Defaults to onSuccess
  kind?: FlowArrowKind;
  // Conditions; defaults to an empty, non-negated GROUP
  conditions?: CompositeConditionDataType;
  // Origin node
  originNodeId: string;
  originAnchor: FlowAnchorSide;
  // Destination node
  destinationNodeId: string;
  destinationAnchor: FlowAnchorSide;
}

// ---- Nodes ----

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

// ---- Canvas ----

export interface FlowCanvasSpec {
  id: string;
  nodes: FlowNodeSpec[];
  arrows: FlowArrowSpec[];
}

// ---- Events ----

// Receives the data of an event and its name. What it returns is ignored, so
// e.g. (data) => list.push(data) is fine. It may be async: it is not awaited,
// and a rejection is only logged.
export type FlowEventListener<D = any, N extends string = string> = (
  data: D,
  name: N,
) => unknown;

// ---- Runner ----

export type StateRunType = "STOP" | "PLAYING" | "PAUSED" | "FINISHED";

// - START, PAUSE, STOP: the state changed to PLAYING, PAUSED or STOP. A call
//   that doesn't change it, e.g. pause() while stopped, has no event.
// - EXECUTE_START, EXECUTE_END: a step begins, and is over. A run that finishes
//   by itself has no STOP: its last EXECUTE_END has the state FINISHED.
export type StateRunEvents =
  | "START"
  | "PAUSE"
  | "STOP"
  | "EXECUTE_START"
  | "EXECUTE_END";

// The runner when an event happened
export interface StateRunEventData {
  state: StateRunType;
  // As getMillisFromStart(), so 0 on STOP
  millisFromStart: number;
}

export interface RunnerOptions {
  // Wait between the end of a step and the start of the next one, 0 or more
  millisSleepBetweenExecutions: number;
}

export interface SimpleStateRunner {
  start(options: RunnerOptions): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  getMillisFromStart(): number;
  // Calls listener each time the event name happens. Returns a function that
  // unsubscribes it. Subscribing the same listener twice to the same name has
  // no effect.
  subscribeRunner<K extends StateRunEvents>(
    name: K,
    listener: FlowEventListener<StateRunEventData, K>,
  ): () => void;
  // Memory of the functions between calls, with the ids that internalExecute
  // receives. The function context belongs to one function, and the execution
  // context is shared by all the functions of the node or arrow. Both last
  // while the node fails or the arrow is false, and then they are removed: the
  // next time begins without memory. A flow loaded with loadJson() begins
  // without memory too, and loadModelAndState() keeps it.
  // Values must be plain data, and a path that doesn't exist is undefined.
  readExecutionContextPath(executionId: number, path: string): any;
  writeExecutionContextPath(executionId: number, path: string, val: any): void;
  destroyExecutionContextPath(executionId: number): void;
  readFunctionContextPath(functionId: string, path: string): any;
  writeFunctionContextPath(functionId: string, path: string, val: any): void;
  destroyFunctionContextPath(functionId: string): void;
  // The complete execution state, as the JSON of a FlowModelAndState: it has
  // the model at the key "model", and also the current executionIds and
  // functionIds of the arrows and the nodes, so the functions keep their
  // memory. It doesn't have the flow itself. A function can call it: the ones
  // that are running at that moment will run again once it is loaded.
  serializeModelAndState(): string;
  // Continues the run that serializeModelAndState() returned, here or in
  // another runner with the same flow. If it was playing it is left PAUSED, and
  // start() resumes it. A function can't call it: it throws during a step.
  loadModelAndState(serialized: string): void;
}

// ---- Execution ----

export interface FlowNodeStatus {
  nodeId: string;
  // true once the node ran successfully; it then waits for an outgoing arrow
  // to evaluate true
  executed: boolean;
  // Failed attempts since the node was last activated. Once it reaches
  // FlowCanvasExecution.MAX_TRIES the node is dead: it doesn't run again, and
  // its onError arrows can take the run elsewhere. Otherwise it stays in
  // currentNodeIds until an arrow activates it again.
  retryCounter: number;
  // Time (epoch millis) before which a failed node is not tried again, see
  // FlowCanvasExecution.retryDelay. 0 when it doesn't wait. A saved status
  // without it loads as 0.
  retryAt: number;
  // Index in the node's executions of the next function to run. After a
  // failed try it points to the function that failed, so the next try
  // continues from there instead of running again the ones that succeeded.
  // Back to 0 when the node finishes, an arrow activates it, or the functions
  // before it are edited. A saved status without it loads as 0.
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

// What loadJson accepts: the run state is optional, so a plain FlowCanvasSpec
// (a flow that never ran) loads too
export type FlowCanvasExecutionLoadSpec = FlowCanvasSpec &
  Partial<Omit<FlowCanvasExecutionSpec, keyof FlowCanvasSpec>>;

// The current ids of an active node or of one of its outgoing arrows, so it has
// either nodeId or arrowId. See FunctionExecutor.internalExecute.
export interface FlowExecutionIds {
  nodeId?: string;
  arrowId?: string;
  executionId: number;
  // The ones of all its functions, also of those that haven't run
  functionIds: string[];
}

// What serializeModelAndState() writes as JSON: a run, without its flow
export interface FlowModelAndState
  extends Omit<FlowCanvasExecutionSpec, keyof FlowCanvasSpec> {
  state: StateRunType;
  // As getMillisFromStart()
  millisFromStart: number;
  // A node or arrow gets its id when it first runs or is evaluated: the ones
  // that still have none are not here
  executionIds: FlowExecutionIds[];
  // The last executionId given, so that none is ever used again
  lastExecutionId: number;
}

export interface FlowEmitter {
  emit(name: string, data: any): void;
}

// Where the run is, from the statuses in currentNodeIds, checked in order:
// - running: a node will run on a coming step, right away or once its retry
//   delay passes
// - waiting: a node waits for one of its arrows to be true, e.g. after the
//   model changes: an onSuccess arrow of a node that ran, or an onError arrow
//   of a dead node
// - stuck: nothing can run or move on, and a node is dead without onError
//   arrows, or ran without onSuccess arrows and is not an end node
// - finished: only end nodes that ran are left
// - idle: no active node, e.g. a flow without start nodes
export type FlowRunState =
  | "running"
  | "waiting"
  | "stuck"
  | "finished"
  | "idle";

// Events the engine emits while it runs a step, with their data. They are a
// topic of their own, apart from the events a flow emits with emit().
export interface FlowEngineEvents {
  // A node starts a try. retryCounter: tries that failed before this one.
  // nextExecution: the function it starts at.
  nodeStarted: { nodeId: string; retryCounter: number; nextExecution: number };
  // A node ran all its functions
  nodeFinished: { nodeId: string };
  // A try of a node failed. nextExecution: the function that failed. retryAt:
  // when it can be tried again. dead: it reached MAX_TRIES and won't run
  // again until an arrow activates it; retryAt is then 0.
  nodeFailed: {
    nodeId: string;
    errorMessage: string;
    retryCounter: number;
    nextExecution: number;
    retryAt: number;
    dead: boolean;
  };
  // The condition of an arrow was true, so the flow left its origin and
  // activated its destination. kind onError: the origin had died.
  arrowTaken: {
    arrowId: string;
    kind: FlowArrowKind;
    originNodeId: string;
    destinationNodeId: string;
  };
  // A function in the conditions of an arrow failed or isn't registered, so
  // the arrow was not taken. Its origin keeps waiting and the arrow is
  // evaluated again on the next step, so this can repeat on every step. It is
  // not added to errors.
  arrowFailed: {
    arrowId: string;
    kind: FlowArrowKind;
    originNodeId: string;
    destinationNodeId: string;
    errorMessage: string;
  };
  // The step changed the run state to finished or, while playing, found it
  // finished, e.g. because its last waiting node was removed
  flowFinished: { time: number; endNodeIds: string[] };
  // A step ended; always the last event of a step
  stepFinished: {
    time: number;
    runState: FlowRunState;
    currentNodeIds: FlowNodeStatus[];
  };
}

export type FlowEngineEventName = keyof FlowEngineEvents;

// The loop of a start(), with the timer of its next step
export interface FlowLoop {
  timer?: ReturnType<typeof setTimeout>;
}

// ---- Domains ----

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

// ---- Validation ----

// error: the run will fail or can't start. warning: the run works, but
// probably not as meant.
export type FlowValidationSeverity = "error" | "warning";

export type FlowValidationCode =
  // error: no node is marked isStart
  | "noStartNode"
  // warning: no path of arrows leads to the node from a start node
  | "unreachableNode"
  // warning: the node is not an end node and has no onSuccess arrows, so a
  // run that reaches it gets stuck
  | "deadEnd"
  // error: no registered function has the name of a node's execution, or of a
  // function used as a value (FUN) in an input or in an arrow's conditions
  | "unknownFunction"
  // error: the function has no input or output with that name
  | "unknownInput"
  | "unknownOutput"
  // error: a required input without default has no value: it is missing,
  // a constant null, or a variable without path
  | "missingInput"
  // error: a constant input doesn't match the valueType of the input.
  // Variables and functions are only checked when the function runs.
  | "invalidInputType"
  // error: a function used as a value (FUN) has no outputs to take it from
  | "noOutput";

export interface FlowValidationProblem {
  severity: FlowValidationSeverity;
  code: FlowValidationCode;
  message: string;
  // The node, or the arrow, that has the problem
  nodeId?: string;
  arrowId?: string;
  // Position of the function in the node's executions
  executionIndex?: number;
  // Name of the input or output. When an input is a function, a problem of
  // that function names its own input or output; the message tells where it is.
  connector?: string;
}

export type ProblemPlace = Omit<
  FlowValidationProblem,
  "severity" | "code" | "message"
>;
