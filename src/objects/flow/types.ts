import type { FlowEventListener } from "./FlowEventBus.js";

export type StateRunType = "STOP" | "PLAYING" | "PAUSED" | "FINISHED";

// - START, PAUSE, STOP: the state changed to PLAYING, PAUSED or STOP. A call
//   that doesn't change it, e.g. pause() while stopped, has no event.
// - EXECUTE_START, EXECUTE_END: a step begins, and is over. A run that finishes
//   by itself has no STOP: its last EXECUTE_END has the state FINISHED.
export type StateRunEvents = "START" | "PAUSE" | "STOP" | "EXECUTE_START" | "EXECUTE_END";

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
}