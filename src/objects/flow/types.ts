export type StateRunType = "STOP" | "PLAYING" | "PAUSED" | "FINISHED";

export interface RunnerOptions {
  // Wait between the end of a step and the start of the next one, 0 or more
  millisSleepBetweenExecutions: number;
}

export interface SimpleStateRunner {
  start(options: RunnerOptions): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  getMillisFromStart(): number;
}