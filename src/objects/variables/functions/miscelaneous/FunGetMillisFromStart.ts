import type { SimpleStateRunner } from "../../../flow/types.js";
import { FunctionExecutor, type FunctionType } from "../FunctionType.js";

export class FunGetMillisFromStart extends FunctionExecutor {
  async internalExecute(
    data: any,
    runner: SimpleStateRunner,
    executionId: number,
    functionId: string,
  ): Promise<any> {
    return {
      out: runner.getMillisFromStart(),
    };
  }

  getFunctionSpec(): FunctionType {
    return {
      name: "getMillisFromStart",
      description: "Return the millis from the start",
      inputs: [
      ],
      outputs: [
        {
          name: "out",
          description: "Millis from the start",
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

