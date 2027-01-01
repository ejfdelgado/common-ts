import {
  compositeConditionFunctionIds,
  evaluateCompositeConditionAsync,
  functionIdsOf,
} from "../variables/dynamic-variable-tools.js";
import {
  hasValue,
  type FunctionExecutor,
  type FunctionLookup,
  type FunctionType,
} from "../variables/functions/FunctionType.js";
import { SimpleObj } from "../SimpleObj.js";
import { sortify } from "../Sortify.js";
import { FlowArrow } from "./FlowArrow.js";
import { FlowCanvas } from "./FlowCanvas.js";
import { coreDomain } from "./FlowDomain.js";
import { FlowEventBus } from "./FlowEventBus.js";
import { validateFlow } from "./FlowValidation.js";
import type { FlowNode } from "./FlowNode.js";
import type {
  FlowArrowKind,
  FlowCanvasExecutionLoadSpec,
  FlowCanvasExecutionSpec,
  FlowCatalogFunction,
  FlowDomainSource,
  FlowEmitter,
  FlowEngineEventName,
  FlowEngineEvents,
  FlowEventListener,
  FlowExecutionError,
  FlowExecutionIds,
  FlowLoop,
  FlowModelAndState,
  FlowNodeStatus,
  FlowRunState,
  FlowSerializable,
  FlowValidationProblem,
  RunnerOptions,
  SimpleStateRunner,
  StateRunEventData,
  StateRunEvents,
  StateRunType,
} from "./types.js";

const RUN_STATES: StateRunType[] = ["STOP", "PLAYING", "PAUSED", "FINISHED"];

export class FlowCanvasExecution
  extends FlowCanvas
  implements
    FlowSerializable,
    FlowCanvasExecutionSpec,
    FlowEmitter,
    SimpleStateRunner
{
  // Failed attempts allowed before a node is considered dead
  static MAX_TRIES = 3;
  // Wait before trying a failed node again (millis): the base after the first
  // failure, doubled after each one, at most the max. A base of 0 turns the
  // wait off, so a failed node is tried again on the next step.
  static RETRY_BASE_DELAY = 1000;
  static RETRY_MAX_DELAY = 60_000;
  // Path in the model where the error of the last node that died is written,
  // as { nodeId, errorMessage, timestamp }, for the conditions of onError
  // arrows and the nodes they lead to. "" turns it off.
  static ERROR_VARIABLE = "lastError";

  time: number = 0;
  currentNodeIds: FlowNodeStatus[] = [];
  // This model is the model that will help to evaluate the conditions
  model: any = {};
  errors: FlowExecutionError[] = [];
  // Moved by start(), pause() and stop(), and to FINISHED by the step that
  // finishes the run. It stays in STOP when the flow is only driven with
  // execute(). Neither it nor its clock are part of getJson().
  state: StateRunType = "STOP";
  // Clock of getMillisFromStart(): the millis played until the last pause, and
  // when it was last started or resumed (epoch millis), null while it is still
  private playedMillis = 0;
  private playingSince: number | null = null;
  // The loop that runs the steps while the state is PLAYING, null otherwise
  private loop: FlowLoop | null = null;
  // Guards against overlapping execute() calls (e.g. the loop and the app)
  private running = false;
  // Current id of each node and arrow, see currentId(). Not part of getJson().
  // By object, so the removed ones don't pile up.
  private currentIds = new WeakMap<FlowNode | FlowArrow, number>();
  private lastId = 0;
  // Copies of the functions before the nextExecution of each status, as they
  // were when they ran. Not part of getJson().
  private ranFunctions = new WeakMap<FlowNodeStatus, FunctionType[]>();
  functionExecutors: { [key: string]: FunctionExecutor } = {};
  // Three topics, with their own listeners, not part of the saved state: the
  // events of the flow (its "emit" functions), the events of the engine, and
  // the ones of the runner (its state and its steps)
  private flowEvents = new FlowEventBus<{ [name: string]: any }>();
  private engineEvents = new FlowEventBus<FlowEngineEvents>("engine");
  private runnerEvents = new FlowEventBus<
    Record<StateRunEvents, StateRunEventData>
  >("runner");
  // Names of the registered domains, and the domain of each function that
  // came with one
  private domainNames = new Set<string>();
  private functionDomains = new Map<string, string>();
  // For the functions used as values, in conditions and inputs
  private findFunction: FunctionLookup = (name) =>
    this.getFunctionExecutor(name);

  constructor(id?: string) {
    super(id);
    // Built in functions
    this.registerDomain(coreDomain);
  }

  // Registers a function on its own, replacing any function with its name
  // (e.g. to change a built-in one). It then belongs to no domain.
  registerFunctionExecutor(fun: FunctionExecutor) {
    const spec = fun.getFunctionSpec();
    this.functionExecutors[spec.name] = fun;
    this.functionDomains.delete(spec.name);
  }

  // Registers the node types and functions of a domain, given as is or as a
  // function that builds it for this canvas. Throws, registering nothing, if
  // the domain has no name, or its name, one of its node types or one of its
  // function names is already registered or repeated: to replace something on
  // purpose use registerNodeType or registerFunctionExecutor.
  registerDomain(source: FlowDomainSource): void {
    const domain = typeof source == "function" ? source(this) : source;
    if (!domain || typeof domain.name != "string" || !domain.name) {
      throw new Error("A domain needs a name");
    }
    if (this.domainNames.has(domain.name)) {
      throw new Error(`Domain ${domain.name} is already registered`);
    }
    const nodeTypes = domain.nodeTypes ?? [];
    const functions = (domain.functions ?? []).map((fun) => ({
      fun,
      name: fun.getFunctionSpec().name,
    }));

    const types = new Set<string>();
    for (const builder of nodeTypes) {
      const taken = Object.prototype.hasOwnProperty.call(
        this.builders,
        builder.type,
      );
      if (taken || types.has(builder.type)) {
        throw new Error(
          `Node type "${builder.type}" of domain ${domain.name} is already registered`,
        );
      }
      types.add(builder.type);
    }
    const names = new Set<string>();
    for (const { name } of functions) {
      if (this.getFunctionExecutor(name) || names.has(name)) {
        throw new Error(
          `Function ${name} of domain ${domain.name} is already registered`,
        );
      }
      names.add(name);
    }

    for (const builder of nodeTypes) {
      this.registerNodeType(builder);
    }
    for (const { fun, name } of functions) {
      this.functionExecutors[name] = fun;
      this.functionDomains.set(name, domain.name);
    }
    this.domainNames.add(domain.name);
  }

  // The registered functions as an editor offers them: a copy of each spec,
  // with its inputs and outputs contract, and its domain. In the order they
  // were registered.
  getFunctionCatalog(): FlowCatalogFunction[] {
    return Object.keys(this.functionExecutors).map((name) => ({
      ...structuredClone(this.functionExecutors[name]!.getFunctionSpec()),
      domain: this.functionDomains.get(name) ?? null,
    }));
  }

  // The problems of the flow, found without running it (see
  // FlowValidationProblem). An empty list means none was found. Running
  // doesn't require it: call it e.g. from an editor or before a run.
  validate(): FlowValidationProblem[] {
    return validateFlow(this);
  }

  // Copies the run state, so the snapshot doesn't change as execute() runs.
  // The model must be plain data (no functions or class instances). To also
  // keep the memory of the functions use serializeModelAndState().
  override getJson(): FlowCanvasExecutionSpec {
    const original = super.getJson();
    return {
      ...original,
      time: this.time,
      currentNodeIds: structuredClone(this.savedStatuses()),
      model: structuredClone(this.model),
      errors: structuredClone(this.errors),
    };
  }

  // The statuses to save. The one of a removed node, which is there until the
  // next step, couldn't be loaded. An outdated one is saved at its first
  // function, without changing it, as its node can be running.
  private savedStatuses(): FlowNodeStatus[] {
    return this.currentNodeIds
      .filter((status) => this.getNode(status.nodeId))
      .map((status) =>
        this.isOutdated(status) ? { ...status, nextExecution: 0 } : status,
      );
  }

  // Replaces the canvas and its run state. Node types must already be
  // registered. A spec without currentNodeIds starts from the isStart nodes,
  // as after reset(); missing time, model and errors get their defaults.
  // If the canvas fails to load or a status is invalid, everything is
  // restored as it was and the error is rethrown. It can't be called while
  // execute() runs, and execute() calls made while it loads are skipped.
  // The loaded run is in STOP: start() continues it from its active nodes.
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
    let stopped = false;
    try {
      await super.loadJson(spec);
      this.currentNodeIds =
        spec.currentNodeIds === undefined
          ? this.startStatuses()
          : this.parseStatuses(spec.currentNodeIds);
      this.time = typeof spec.time == "number" ? spec.time : 0;
      this.model = structuredClone(spec.model ?? {});
      // The spec has no ids, so its contexts belong to no execution
      this.cleanContexts();
      this.errors = structuredClone(spec.errors ?? []);
      stopped = this.leavePlaying("STOP");
    } catch (error) {
      Object.assign(this, previous);
      throw error;
    } finally {
      this.running = false;
    }
    if (stopped) {
      this.emitRunner("STOP");
    }
  }

  // The whole run as a JSON string, for loadModelAndState(): see
  // FlowModelAndState. As in getJson(), the model must be plain data. It can be
  // called at any time, also by a function or a listener during a step: the
  // functions that haven't ended then are saved as not run yet.
  serializeModelAndState(): string {
    const saved: FlowModelAndState = {
      model: this.model ?? {},
      state: this.state,
      millisFromStart: this.getMillisFromStart(),
      time: this.time,
      currentNodeIds: this.savedStatuses(),
      errors: this.errors,
      executionIds: this.listExecutionIds(),
      lastExecutionId: this.lastId,
    };
    return JSON.stringify(saved);
  }

  // Replaces the run with one saved by serializeModelAndState(). Its flow is
  // not saved, so it must be on the canvas already: see loadJson(). The nodes
  // and arrows get their ids back, so their functions remember: e.g. a sleep
  // goes on with the time it had left.
  // It never plays. A run that was playing is loaded as paused, so start()
  // resumes it and its clock; the other states are loaded as they are.
  // As loadJson(), it can't be called while execute() runs, and it changes
  // nothing if it throws: when the JSON is not a saved run, or a node that was
  // active is not on the canvas.
  loadModelAndState(serialized: string): void {
    if (this.running) {
      throw new Error("Cannot load while execute() is running");
    }
    const saved = FlowCanvasExecution.parseModelAndState(serialized);
    const currentNodeIds = this.parseStatuses(saved.currentNodeIds);
    const currentIds = this.parseExecutionIds(saved);

    this.model = saved.model;
    this.time = saved.time;
    this.errors = saved.errors;
    this.currentNodeIds = currentNodeIds;
    this.currentIds = currentIds;
    // Also past the ids given here, so that none is used again
    this.lastId = Math.max(this.lastId, saved.lastExecutionId);
    // The contexts without an id are over: the ones of an arrow that is not on
    // the canvas any more or, if it was saved during a step, of a node that had
    // just ended
    this.cleanContexts();

    const state = saved.state == "PLAYING" ? "PAUSED" : saved.state;
    const changed = this.leavePlaying(state, saved.millisFromStart);
    if (changed && state != "FINISHED") {
      this.emitRunner(state == "PAUSED" ? "PAUSE" : "STOP");
    }
  }

  // Throws if it isn't what serializeModelAndState() writes. Its statuses and
  // ids need the canvas: see parseStatuses() and parseExecutionIds().
  private static parseModelAndState(serialized: string): FlowModelAndState {
    const saved = JSON.parse(serialized);
    const isValid =
      hasValue(saved?.model) &&
      RUN_STATES.includes(saved.state) &&
      [saved.millisFromStart, saved.time, saved.lastExecutionId].every(
        (value) => typeof value == "number",
      ) &&
      Array.isArray(saved.errors) &&
      Array.isArray(saved.executionIds);
    if (!isValid) {
      throw new Error("Not a run saved with serializeModelAndState()");
    }
    return saved;
  }

  private listExecutionIds(): FlowExecutionIds[] {
    const list: FlowExecutionIds[] = [];
    for (const item of this.activeItems()) {
      const executionId = this.currentIds.get(item);
      if (executionId === undefined) {
        continue;
      }
      if (item instanceof FlowArrow) {
        const functionIds = compositeConditionFunctionIds(
          item.conditions,
          `${executionId}`,
        );
        list.push({ arrowId: item.id, executionId, functionIds });
      } else {
        // As executeNode() gives them
        const functionIds = item.executions.flatMap((element, i) =>
          functionIdsOf(element, `${executionId}.${i}`),
        );
        list.push({ nodeId: item.id, executionId, functionIds });
      }
    }
    return list;
  }

  // The saved id of each node and arrow, without the ones that are not on the
  // canvas any more. The function ids are not read: each one is the id of its
  // node or arrow followed by the place of the function.
  private parseExecutionIds({
    executionIds,
    lastExecutionId,
  }: FlowModelAndState): WeakMap<FlowNode | FlowArrow, number> {
    const ids = new WeakMap<FlowNode | FlowArrow, number>();
    for (const { nodeId, arrowId, executionId } of executionIds) {
      if (
        !Number.isInteger(executionId) ||
        executionId < 1 ||
        executionId > lastExecutionId
      ) {
        throw new Error(`Invalid executionId ${executionId}`);
      }
      const item =
        (nodeId !== undefined && this.getNode(nodeId)) ||
        (arrowId !== undefined && this.getArrow(arrowId));
      if (item) {
        ids.set(item, executionId);
      }
    }
    return ids;
  }

  // Copies of the saved statuses. Throws if one points to a node that isn't
  // on the canvas, appears twice, or has invalid fields. nextExecution
  // defaults to 0 and can't be past the end of the node's executions; retryAt
  // defaults to 0.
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
        retryAt = 0,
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
        nextExecution > node.executions.length ||
        typeof retryAt != "number" ||
        !Number.isFinite(retryAt) ||
        retryAt < 0
      ) {
        throw new Error(`Invalid status for node ${node.id}`);
      }
      seen.add(node.id);
      const status: FlowNodeStatus = {
        nodeId: node.id,
        executed,
        retryCounter: retryCounter!,
        nextExecution,
        retryAt,
      };
      const ran = node.executions.slice(0, nextExecution);
      this.ranFunctions.set(status, structuredClone(ran));
      return status;
    });
  }

  // true if the functions that the node already ran were edited. nextExecution
  // is a position, so it would point to another function: the node has to start
  // again.
  private isOutdated(status: FlowNodeStatus): boolean {
    const { nodeId, nextExecution } = status;
    if (nextExecution == 0) {
      return false;
    }
    const executions = this.getNode(nodeId)?.executions ?? [];
    if (nextExecution > executions.length) {
      return true;
    }
    // Undefined if the app wrote the status, which is then trusted
    const ran = this.ranFunctions.get(status);
    return (
      ran !== undefined &&
      sortify(ran) != sortify(executions.slice(0, nextExecution))
    );
  }

  // Makes the node start again from its first function if it is outdated, with
  // another id, so its functions don't get the memory of others. It keeps its
  // failed tries.
  private restartIfOutdated(node: FlowNode, status: FlowNodeStatus) {
    if (this.isOutdated(status)) {
      status.nextExecution = 0;
      this.ranFunctions.delete(status);
      this.currentIds.delete(node);
    }
  }

  private startStatuses(): FlowNodeStatus[] {
    return this.nodes
      .filter((node) => node.isStart)
      .map((node) => this.activate(node.id));
  }

  // Status of a node that is activated now: it runs on the next step, from its
  // first function. The node and its outgoing arrows get new ids, so nothing
  // kept by id (e.g. when a sleep began) goes on from its last activation.
  private activate(nodeId: string): FlowNodeStatus {
    for (const item of this.itemsOf(nodeId)) {
      this.currentIds.delete(item);
    }
    return {
      nodeId,
      executed: false,
      retryCounter: 0,
      nextExecution: 0,
      retryAt: 0,
    };
  }

  // What has an id while a node is active: the node and its outgoing arrows
  private itemsOf(nodeId: string): (FlowNode | FlowArrow)[] {
    const node = this.getNode(nodeId);
    if (!node) {
      return [];
    }
    const arrows = node.getArrowsOrigin().map((id) => this.getArrow(id));
    return [node, ...arrows.filter((arrow) => arrow !== undefined)];
  }

  // An outdated node is left out, as it will get another id
  private activeItems(): (FlowNode | FlowArrow)[] {
    return this.currentNodeIds.flatMap((status) => {
      const items = this.itemsOf(status.nodeId);
      return this.isOutdated(status) ? items.slice(1) : items;
    });
  }

  // Starts a new run from the nodes marked isStart, and clears the errors and
  // the clock. The model is kept. It stays playing or paused if it was.
  async reset() {
    this.restart();
    if (this.state == "FINISHED") {
      this.state = "STOP";
      this.emitRunner("STOP");
    }
  }

  private restart() {
    this.time = 0;
    this.errors = [];
    this.currentNodeIds = this.startStatuses();
    this.playedMillis = 0;
    if (this.playingSince !== null) {
      this.playingSince = Date.now();
    }
  }

  isDead(status: FlowNodeStatus): boolean {
    const cls = this.constructor as typeof FlowCanvasExecution;
    return !status.executed && status.retryCounter >= cls.MAX_TRIES;
  }

  // Wait (millis) before the next try of a node that failed the given number
  // of times: RETRY_BASE_DELAY, doubled after each failure, at most
  // RETRY_MAX_DELAY. 0 before any failure or when the base is 0.
  retryDelay(failures: number): number {
    const cls = this.constructor as typeof FlowCanvasExecution;
    if (failures < 1 || cls.RETRY_BASE_DELAY <= 0) {
      return 0;
    }
    return Math.min(
      cls.RETRY_BASE_DELAY * 2 ** (failures - 1),
      cls.RETRY_MAX_DELAY,
    );
  }

  // The arrow kind that can move the node on now: onSuccess once it ran
  // (none for an end node, where the run stops), onError once it died, none
  // while it still has to run
  private movingKind(
    node: FlowNode,
    status: FlowNodeStatus,
  ): FlowArrowKind | null {
    if (status.executed) {
      return node.isEnd ? null : "onSuccess";
    }
    return this.isDead(status) ? "onError" : null;
  }

  private hasArrows(node: FlowNode, kind: FlowArrowKind): boolean {
    return node
      .getArrowsOrigin()
      .some((arrowId) => this.getArrow(arrowId)?.kind == kind);
  }

  // See FlowRunState. Statuses of removed nodes are ignored.
  getRunState(): FlowRunState {
    let waiting = false;
    let stuck = false;
    let ended = false;
    for (const status of this.currentNodeIds) {
      const node = this.getNode(status.nodeId);
      if (!node) {
        continue;
      }
      const kind = this.movingKind(node, status);
      if (!status.executed && !kind) {
        // Still has to run, maybe after its retry delay
        return "running";
      }
      if (status.executed && node.isEnd) {
        ended = true;
      } else if (kind && this.hasArrows(node, kind)) {
        waiting = true;
      } else {
        // Dead or ran, with nowhere to go
        stuck = true;
      }
    }
    if (waiting) {
      return "waiting";
    }
    if (stuck) {
      return "stuck";
    }
    return ended ? "finished" : "idle";
  }

  // Calls listener each time the engine emits the event name while it runs a
  // step. Returns a function that unsubscribes it. Listeners are called during
  // the step: a call to execute() or loadJson() from a listener is skipped or
  // throws, so schedule it instead (e.g. with setTimeout).
  subscribeEngine<K extends FlowEngineEventName>(
    name: K,
    listener: FlowEventListener<FlowEngineEvents[K], K>,
  ): () => void {
    return this.engineEvents.subscribe(name, listener);
  }

  // Returns false if the listener was not subscribed to name
  unsubscribeEngine<K extends FlowEngineEventName>(
    name: K,
    listener: FlowEventListener<FlowEngineEvents[K], K>,
  ): boolean {
    return this.engineEvents.unsubscribe(name, listener);
  }

  // See StateRunEvents. Listeners are called right when the event happens, once
  // the state is up to date, so they can call start(), pause() or stop(). On
  // EXECUTE_END the step is over, so execute() and loadJson() work too.
  subscribeRunner<K extends StateRunEvents>(
    name: K,
    listener: FlowEventListener<StateRunEventData, K>,
  ): () => void {
    return this.runnerEvents.subscribe(name, listener);
  }

  private emitRunner(name: StateRunEvents) {
    this.runnerEvents.emit(name, {
      state: this.state,
      millisFromStart: this.getMillisFromStart(),
    });
  }

  // One step of the flow. start() calls it in a loop. It can also be called
  // directly, to run a flow step by step without start(), or to not wait for
  // the next step of the loop (e.g. after the model changes). A call made while
  // the previous one is still running is skipped, and so are the ones made
  // while the flow is paused. Emits the engine events of the step (see
  // FlowEngineEvents), between EXECUTE_START and EXECUTE_END of the runner.
  async execute() {
    if (this.running || this.state == "PAUSED") {
      return;
    }
    this.running = true;
    try {
      this.time = Date.now();
      this.emitRunner("EXECUTE_START");
      // Drop statuses whose node was removed from the canvas
      this.currentNodeIds = this.currentNodeIds.filter((status) =>
        this.getNode(status.nodeId),
      );
      const previousRunState = this.getRunState();

      // 1. Run every pending node at the same time, one try each per step.
      // A failed node waits until its retryAt.
      const pending = this.currentNodeIds.filter(
        (status) =>
          !status.executed &&
          !this.isDead(status) &&
          status.retryAt <= this.time,
      );
      await Promise.all(
        pending.map((status) => {
          // Undefined if a listener removed it while the previous ones started
          const node = this.getNode(status.nodeId);
          return node && this.runNode(node, status);
        }),
      );

      // 2. Evaluate the outgoing arrows that can move each node on: the
      // onSuccess arrows of the nodes that ran (except end nodes, where the
      // run stops) and the onError arrows of the dead ones. Pending and
      // failed nodes don't move on.
      const statuses = this.currentNodeIds;
      const candidates: FlowArrow[] = [];
      for (const status of statuses) {
        // Undefined if it was removed while the functions ran
        const node = this.getNode(status.nodeId);
        const kind = node ? this.movingKind(node, status) : null;
        if (!node || !kind) {
          continue;
        }
        for (const arrowId of node.getArrowsOrigin()) {
          const arrow = this.getArrow(arrowId);
          if (arrow && arrow.kind == kind) {
            candidates.push(arrow);
          }
        }
      }
      const results = await Promise.all(
        candidates.map((arrow) =>
          this.isArrowTrue(arrow, this.currentId(arrow)),
        ),
      );
      const origins = new Set<string>();
      const destinations = new Set<string>();
      const taken: FlowEngineEvents["arrowTaken"][] = [];
      candidates.forEach((arrow, i) => {
        if (!results[i]) {
          return;
        }
        // Its next evaluation gets a new id. It keeps its id until all the
        // arrows are evaluated, as the run can be saved in the meantime.
        this.currentIds.delete(arrow);
        // The functions of the conditions take time: skip the arrows removed
        // meanwhile, and all of them if reset() started another run
        if (
          this.currentNodeIds === statuses &&
          this.getArrow(arrow.id) === arrow
        ) {
          origins.add(arrow.originNodeId);
          destinations.add(arrow.destinationNodeId);
          taken.push({
            arrowId: arrow.id,
            kind: arrow.kind,
            originNodeId: arrow.originNodeId,
            destinationNodeId: arrow.destinationNodeId,
          });
        }
      });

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
        const status = this.activate(nodeId);
        if (index >= 0) {
          this.currentNodeIds[index] = status;
        } else {
          this.currentNodeIds.push(status);
        }
      }

      this.cleanContexts();

      // 5. Report the moves and the end of the step, once the statuses are
      // up to date
      for (const arrow of taken) {
        this.engineEvents.emit("arrowTaken", arrow);
      }
      const runState = this.getRunState();
      // Also if it was paused during this step: nothing is left to resume
      const played = this.state != "STOP" && this.state != "FINISHED";
      if (
        runState == "finished" &&
        (played || previousRunState != "finished")
      ) {
        if (played) {
          this.leavePlaying("FINISHED");
        }
        this.engineEvents.emit("flowFinished", {
          time: this.time,
          endNodeIds: this.currentNodeIds.map((status) => status.nodeId),
        });
      }
      this.engineEvents.emit("stepFinished", {
        time: this.time,
        runState,
        currentNodeIds: this.currentNodeIds,
      });
    } finally {
      this.running = false;
      this.emitRunner("EXECUTE_END");
    }
  }

  // Number that identifies the tries of a node, or the evaluations of an
  // arrow, until it succeeds: it is the same each time the node fails or the
  // arrow is false, and a new one after the node ran or the arrow was true.
  // Both also get a new one when the node (the origin of the arrow) is
  // activated again. No two nodes or arrows of the canvas share one, and they
  // are never used again.
  private currentId(item: FlowNode | FlowArrow): number {
    let id = this.currentIds.get(item);
    if (id === undefined) {
      id = ++this.lastId;
      this.currentIds.set(item, id);
    }
    return id;
  }

  // Never rejects: an arrow whose conditions can't be evaluated is not true,
  // even if they are negated
  private async isArrowTrue(arrow: FlowArrow, id: number): Promise<boolean> {
    try {
      return await evaluateCompositeConditionAsync(
        arrow.conditions,
        this.model,
        this.findFunction,
        this,
        id,
      );
    } catch (error) {
      this.engineEvents.emit("arrowFailed", {
        arrowId: arrow.id,
        kind: arrow.kind,
        originNodeId: arrow.originNodeId,
        destinationNodeId: arrow.destinationNodeId,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  // Never rejects, so Promise.all always waits for every node. The events are
  // emitted outside the try, so a listener can't turn a success into a failure.
  private async runNode(node: FlowNode, status: FlowNodeStatus) {
    this.restartIfOutdated(node, status);
    // Before the event, as a listener can save the run
    this.currentId(node);
    this.engineEvents.emit("nodeStarted", {
      nodeId: node.id,
      retryCounter: status.retryCounter,
      nextExecution: status.nextExecution,
    });
    let errorMessage: string | null = null;
    try {
      // Again, as a listener can edit the node
      this.restartIfOutdated(node, status);
      await this.executeNode(node, status, this.currentId(node));
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    }
    if (errorMessage === null) {
      status.executed = true;
      status.nextExecution = 0;
      this.ranFunctions.delete(status);
      status.retryAt = 0;
      // Its next run gets a new id
      this.currentIds.delete(node);
      this.engineEvents.emit("nodeFinished", { nodeId: node.id });
      return;
    }
    // status.nextExecution stays at the function that failed
    status.retryCounter++;
    const timestamp = Date.now();
    const dead = this.isDead(status);
    status.retryAt = dead
      ? 0
      : timestamp + this.retryDelay(status.retryCounter);
    this.errors.push({ timestamp, nodeId: node.id, errorMessage });
    if (dead) {
      this.writeLastError({ nodeId: node.id, errorMessage, timestamp });
    }
    this.engineEvents.emit("nodeFailed", {
      nodeId: node.id,
      errorMessage,
      retryCounter: status.retryCounter,
      nextExecution: status.nextExecution,
      retryAt: status.retryAt,
      dead,
    });
  }

  // Writes the error of a node that died at ERROR_VARIABLE, before the
  // arrows are evaluated. Skipped if the model is not an object.
  private writeLastError(error: FlowExecutionError) {
    const cls = this.constructor as typeof FlowCanvasExecution;
    if (this.model !== null && typeof this.model == "object") {
      SimpleObj.recreate(this.model, cls.ERROR_VARIABLE, { ...error });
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
    executionId: number,
  ): Promise<void> {
    // A copy, as the app can edit the node while the functions run: this try
    // goes on with the ones it began with
    const executions = structuredClone(node.executions);
    for (let i = status.nextExecution; i < executions.length; i++) {
      const element = executions[i]!;
      const executor = this.getFunctionExecutor(element.name);
      if (!executor) {
        throw new Error(`No executor with name ${element.name}`);
      }
      await executor.execute(
        element,
        this.model,
        this,
        this.findFunction,
        executionId,
        `${executionId}.${i}`,
        // Along with its outputs: if another function saved the run between
        // both, it would have the outputs and still run this one again
        () => {
          status.nextExecution = i + 1;
          this.ranFunctions.set(status, executions.slice(0, i + 1));
        },
      );
    }
  }

  // Own keys only, so names like "toString" don't match Object methods
  getFunctionExecutor(name: string): FunctionExecutor | undefined {
    return Object.prototype.hasOwnProperty.call(this.functionExecutors, name)
      ? this.functionExecutors[name]
      : undefined;
  }

  // Calls listener each time the flow emits the event name, e.g. with the
  // "emit" function of a node. Returns a function that unsubscribes it.
  // Subscribing the same listener twice to the same name has no effect.
  subscribe(name: string, listener: FlowEventListener): () => void {
    return this.flowEvents.subscribe(name, listener);
  }

  // Returns false if the listener was not subscribed to name
  unsubscribe(name: string, listener: FlowEventListener): boolean {
    return this.flowEvents.unsubscribe(name, listener);
  }

  // Notifies the listeners of the flow event name (see FlowEventBus). A
  // listener that throws or rejects doesn't fail the node: a failed node
  // would emit again on its retry, and the listeners before it would get the
  // event twice.
  emit(name: string, data: any): void {
    this.flowEvents.emit(name, data);
  }

  // Plays the flow: starts its clock and a loop that calls execute() until the
  // run finishes, pause() or stop() is called, or another run is loaded. The
  // first step runs right after this call, and each next one
  // millisSleepBetweenExecutions after the previous one ended, so steps never
  // overlap.
  // - paused, also by loadModelAndState(): resumes the run and its clock where
  //   they were
  // - finished, stopped or without active nodes: starts a new run, see reset()
  // - otherwise, e.g. after loadJson(): continues from the active nodes, with
  //   the clock at 0
  // It resolves once playing, not when the run ends: subscribe to the engine
  // event flowFinished for that. A run that is waiting or stuck keeps playing,
  // as a change of the model or the canvas can move it on.
  // Does nothing if it is already playing; to change the sleep, pause it first.
  // Rejects if the sleep is not a number of millis.
  async start(options: RunnerOptions): Promise<void> {
    const sleep = options.millisSleepBetweenExecutions;
    if (!Number.isFinite(sleep) || sleep < 0) {
      throw new Error(
        `millisSleepBetweenExecutions must be 0 or more, got ${sleep}`,
      );
    }
    if (this.state == "PLAYING") {
      return;
    }
    const resumes = this.state == "PAUSED";
    const runState = this.getRunState();
    this.state = "PLAYING";
    this.playingSince = Date.now();
    this.startLoop(sleep);
    if (!resumes) {
      this.playedMillis = 0;
      if (runState == "finished" || runState == "idle") {
        this.restart();
      }
    }
    this.emitRunner("START");
  }

  // Stops the loop and the clock until start(). Does nothing if it is not
  // playing. It doesn't wait for the step in progress, which runs to its end,
  // so a function of the flow can call it.
  async pause(): Promise<void> {
    if (this.state == "PLAYING") {
      this.leavePlaying("PAUSED");
      this.emitRunner("PAUSE");
    }
  }

  // Ends the run, whatever its state: the loop stops, no node is left active
  // and the clock goes back to 0. The model is kept, and the errors too until
  // start() begins a new run. As pause(), it doesn't wait for the step in
  // progress: its functions run to their end, but it takes no more arrows.
  async stop(): Promise<void> {
    this.currentNodeIds = [];
    this.cleanContexts();
    if (this.leavePlaying("STOP")) {
      this.emitRunner("STOP");
    }
  }

  // Time played since start(), without the time it was paused. It stays still
  // while paused and once finished, and is 0 when stopped.
  getMillisFromStart(): number {
    if (this.playingSince === null) {
      return this.playedMillis;
    }
    // The system time can be set back
    return this.playedMillis + Math.max(0, Date.now() - this.playingSince);
  }

  // Runs steps until another loop starts or leavePlaying() ends this one,
  // which can happen during a step
  private startLoop(sleep: number) {
    const loop: FlowLoop = {};
    this.loop = loop;
    const step = async () => {
      await this.execute();
      if (this.loop === loop) {
        loop.timer = setTimeout(step, sleep);
      }
    };
    loop.timer = setTimeout(step, 0);
  }

  // Every way out of PLAYING goes through here, so the loop and the clock
  // never outlive it. The clock is left at playedMillis, or at 0 on STOP.
  // Returns true if the state changed.
  private leavePlaying(
    state: StateRunType,
    playedMillis = this.getMillisFromStart(),
  ): boolean {
    clearTimeout(this.loop?.timer);
    this.loop = null;
    this.playedMillis = state == "STOP" ? 0 : playedMillis;
    this.playingSince = null;
    const changed = this.state != state;
    this.state = state;
    return changed;
  }

  // The contexts are the memory of the functions between calls, see
  // SimpleStateRunner. They are kept in the model, whose key "internal" is
  // reserved for them: internal.exec7 is the one of the execution 7, and
  // internal.fun7_0_a the one of its function 7.0.a.
  getExecutionContextPath(executionId: number, path?: string) {
    if (typeof path == "string") {
      return `internal.exec${executionId}.${path}`;
    } else {
      return `internal.exec${executionId}`;
    }
  }

  getFunctionContextPath(functionId: string, path?: string) {
    if (typeof path == "string") {
      return `internal.fun${functionId.replace(/\./ig, "_")}.${path}`;
    } else {
      return `internal.fun${functionId.replace(/\./ig, "_")}`;
    }
  }

  // Values are copied in and out, as the inputs of a function, so it can't
  // change the model without writing. undefined if the path doesn't exist.
  readExecutionContextPath(executionId: number, path: string): any {
    const completePath = this.getExecutionContextPath(executionId, path);
    return structuredClone(SimpleObj.getValue(this.model, completePath));
  }

  writeExecutionContextPath(executionId: number, path: string, val: any): void {
    const completePath = this.getExecutionContextPath(executionId, path);
    SimpleObj.recreate(this.model, completePath, structuredClone(val));
  }

  destroyExecutionContextPath(executionId: number): void {
    const completePath = this.getExecutionContextPath(executionId);
    this.destroyContext(completePath);
  }

  readFunctionContextPath(functionId: string, path: string): any {
    const completePath = this.getFunctionContextPath(functionId, path);
    return structuredClone(SimpleObj.getValue(this.model, completePath));
  }

  writeFunctionContextPath(functionId: string, path: string, val: any): void {
    const completePath = this.getFunctionContextPath(functionId, path);
    SimpleObj.recreate(this.model, completePath, structuredClone(val));
  }

  destroyFunctionContextPath(functionId: string): void {
    const completePath = this.getFunctionContextPath(functionId);
    this.destroyContext(completePath);
  }

  // Removes from the model the contexts of the executions that are over: the
  // ones whose id is not the current one of an active node or of its arrows.
  // Nothing reads them again, and each activation would leave its own.
  private cleanContexts() {
    const contexts = SimpleObj.getValue(this.model, "internal");
    if (!contexts) {
      return;
    }
    const current = new Set(
      this.activeItems().map((item) => this.currentIds.get(item)),
    );
    for (const name of Object.keys(contexts)) {
      const id = /^(?:exec|fun)(\d+)(?:_|$)/.exec(name)?.[1];
      if (id !== undefined && !current.has(Number(id))) {
        this.destroyContext(`internal.${name}`);
      }
    }
  }

  // Removes a context from the model, and "internal" too once it is empty
  private destroyContext(completePath: string) {
    const [root, name] = completePath.split(".") as [string, string];
    const contexts = SimpleObj.getValue(this.model, root);
    if (typeof contexts != "object" || contexts === null) {
      return;
    }
    delete contexts[name];
    if (Object.keys(contexts).length == 0) {
      delete this.model[root];
    }
  }
}
