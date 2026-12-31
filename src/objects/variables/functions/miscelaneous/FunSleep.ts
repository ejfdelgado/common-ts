import type { SimpleStateRunner } from "../../../flow/types.js";
import { FunctionExecutor, type FunctionType } from "../FunctionType.js";

export class FunSleep extends FunctionExecutor {
  async internalExecute(
    data: any,
    runner: SimpleStateRunner,
    executionId: number,
    functionId: string,
  ): Promise<any> {
    return {
      out: false,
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
