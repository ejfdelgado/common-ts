export type StateRunType = "STOP" | "PLAYING" | "PAUSED" | "FINISHED";

export interface SimpleStateRunner {
  start(): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  getMillisFromStart(): number;
}