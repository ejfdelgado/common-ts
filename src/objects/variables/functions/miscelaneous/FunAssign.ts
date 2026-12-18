import { FunctionExecutor, type FunctionType } from "../FunctionType.js";

export class FunAssign extends FunctionExecutor {
  async internalExecute(data: any): Promise<any> {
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
