import type { SimpleStateRunner } from "../../../flow/types.js";
import { FunctionExecutor, type FunctionType } from "../FunctionType.js";

export class FunSum extends FunctionExecutor {
  async internalExecute(
    data: any,
    runner: SimpleStateRunner,
    executionId: number,
    functionId: string,
  ): Promise<any> {
    const in1 = typeof data.in1 == "number" && !isNaN(data.in1) ? data.in1 : 0;
    const in2 = typeof data.in2 == "number" && !isNaN(data.in2) ? data.in2 : 0;
    return {
      out: in1 + in2,
    };
  }

  getFunctionSpec(): FunctionType {
    return {
      name: "sum",
      description: "Sum two values",
      inputs: [
        {
          name: "in1",
          description: "First number",
          valueType: "number",
          source: {
            type: "CONS",
            constant: null,
            variable: "null",
          },
        },
        {
          name: "in2",
          description: "Second number",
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
          description: "in1 plus in2; an input without value counts as 0",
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
