import type { DynamicVariableRef } from "../types/DynamicVariables";

export interface FunConnectorType {
  name: string;
  source: DynamicVariableRef;
}

export interface FunctionType {
  name: string;
  description?: string;
  inputs: FunConnectorType[];
  outputs: FunConnectorType[];
}

export abstract class FunctionExecutor {
  abstract internalExecute(data: any): Promise<any>;

  abstract getFunctionSpec(): FunctionType;

  async execute(spec: FunctionType, model: any): Promise<void> {
    const inputModel = FunctionExecutor.buildInputModel(spec, model);
    const response = await this.internalExecute(inputModel);
    spec.outputs.forEach((detail) => {
      const { name, source } = detail;
      const value = response[name];
      // TODO
      // Assign the "value" to the "source" in the model ignoring if it is a type = CONS
    });
  }

  static buildInputModel(spec: FunctionType, model: any) {
    return FunctionExecutor.buildModelFromConnectors(spec.inputs, model);
  }

  static buildModelFromConnectors(
    connectors: FunConnectorType[],
    model: any,
  ): { [key: string]: any } {
    // TODO
    // Read the specified connectors using the model and return a copy of each value
    return {};
  }
}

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
