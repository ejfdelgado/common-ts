import type { SimpleStateRunner } from "../../../flow/types.js";
import { FunctionExecutor, type FunctionType } from "../FunctionType.js";

// The millis count from the first call with a functionId, and only while the
// flow plays: not while it is paused or saved, nor if it runs without start().
// It is for the conditions of an arrow, that are evaluated on each step until
// they are true.
export class FunSleep extends FunctionExecutor {
  async internalExecute(
    data: any,
    runner: SimpleStateRunner,
    executionId: number,
    functionId: string,
  ): Promise<any> {
    const now = runner.getMillisFromStart();
    let startedAt = runner.readFunctionContextPath(functionId, "startedAt");
    if (startedAt === undefined) {
      startedAt = now;
      runner.writeFunctionContextPath(functionId, "startedAt", startedAt);
    }
    // It is not forgotten once completed: the arrow can still be false because
    // of its other conditions, and the sleep must not begin again
    return {
      out: now - startedAt >= data.in,
    };
  }

  getFunctionSpec(): FunctionType {
    return {
      name: "sleep",
      description: "sleep some millis",
      inputs: [
        {
          name: "in",
          description: "millis to sleep",
          valueType: "number",
          required: true,
          source: {
            type: "CONS",
            constant: null,
            variable: "null",
          },
        },
      ],
      outputs: [
        {
          name: "out",
          description: "false if the time is not completed, true if the time is completed",
          valueType: "boolean",
          source: {
            type: "CONS",
            constant: null,
            variable: "null",
          },
        },
      ],
    };
  }
}
