import { FunctionExecutor, type FunctionType } from "../FunctionType.js";

export class FunGetDate extends FunctionExecutor {
  async internalExecute(data: any): Promise<any> {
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
