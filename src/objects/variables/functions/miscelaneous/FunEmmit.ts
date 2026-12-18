import type { FlowEmmiter } from "../../../flow/FlowCanvasExecution.js";
import { FunctionExecutor, type FunctionType } from "../FunctionType.js";

export class FunEmmit extends FunctionExecutor {
  emmiter: FlowEmmiter;
  constructor(emmiter: FlowEmmiter) {
    super();
    this.emmiter = emmiter;
  }

  async internalExecute(data: any): Promise<any> {
    this.emmiter.emmit(data.name, data.data);
    return {};
  }

  getFunctionSpec(): FunctionType {
    return {
      name: "emmit",
      description: "Emmit an event with the given name and optional data",
      inputs: [
        {
          name: "name",
          source: {
            type: "CONS",
            constant: null,
            variable: "null",
          },
        },
        {
          name: "data",
          source: {
            type: "CONS",
            constant: null,
            variable: "null",
          },
        },
      ],
      outputs: [],
    };
  }
}
