import type { SimpleStateRunner } from "../../../flow/types.js";
import { FunctionExecutor, type FunctionType } from "../FunctionType.js";

export class FunAssign extends FunctionExecutor {
  async internalExecute(
    data: any,
    runner: SimpleStateRunner,
    executionId: number,
    functionId: string,
  ): Promise<any> {
    // Returns as "out" the "in" value.
    return {
      out: data.in,
    };
  }

  getFunctionSpec(): FunctionType {
    return {
      name: "assign",
      description: "Assign a variable",
      inputs: [
        {
          name: "in",
          description: "Value to copy",
          valueType: "any",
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
          description: "Copy of the input",
          valueType: "any",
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
