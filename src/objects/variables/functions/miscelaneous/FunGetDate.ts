import type { SimpleStateRunner } from "../../../flow/types.js";
import { FunctionExecutor, type FunctionType } from "../FunctionType.js";

export class FunGetDate extends FunctionExecutor {
  async internalExecute(
    data: any,
    runner: SimpleStateRunner,
    executionId: number,
    functionId: string,
  ): Promise<any> {
    return {
      out: Date.now(),
    };
  }

  getFunctionSpec(): FunctionType {
    return {
      name: "getDate",
      description: "Return the date",
      inputs: [
      ],
      outputs: [
        {
          name: "out",
          description: "Current time in epoch millis",
          valueType: "number",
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
