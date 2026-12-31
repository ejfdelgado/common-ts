import type { SimpleStateRunner } from "../../../flow/types.js";
import { FunctionExecutor, type FunctionType } from "../FunctionType.js";

export class FunIncrement extends FunctionExecutor {
  async internalExecute(
    data: any,
    runner: SimpleStateRunner,
    executionId: number,
    functionId: string,
  ): Promise<any> {
    return {
      out: typeof data.in == "number" && !isNaN(data.in) ? data.in + 1 : 0,
    };
  }

  getFunctionSpec(): FunctionType {
    return {
      name: "increment",
      description: "Increments by 1 the given input value",
      inputs: [
        {
          name: "in",
          description: "Number to increment",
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
          description: "The input plus 1, or 0 without input",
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
