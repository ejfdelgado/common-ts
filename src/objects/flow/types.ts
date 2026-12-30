export type StateRunType = "STOP" | "PLAYING" | "PAUSED" | "FINISHED";

export interface RunnerOptions {
  millisSleepBetweenExecutions: number;
}

export interface SimpleStateRunner {
  start(options: RunnerOptions): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  getMillisFromStart(): number;
}