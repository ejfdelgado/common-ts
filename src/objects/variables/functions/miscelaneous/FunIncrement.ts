import { FunctionExecutor, type FunctionType } from "../FunctionType";

export class FunIncrement extends FunctionExecutor {
  async internalExecute(data: any): Promise<any> {
    return {
      out: typeof data.in == "number" && !isNaN(data.in) ? data.i++ : 0,
    };
  }

  getFunctionSpec(): FunctionType {
    return {
      name: "increment",
      description: "Increments by 1 the given input value",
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
