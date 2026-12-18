import type { DynamicVariableRef } from "../types/DynamicVariables.js";
import { resolveDynamicVariable } from "../dynamic-variable-tools.js";
import { SimpleObj } from "../../SimpleObj.js";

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
      // Only a VAR with a path can receive a value, a CONS output is ignored
      if (source?.type !== "VAR" || !source.variable) {
        return;
      }
      const value = response?.[name];
      // Missing parents of the path are created
      SimpleObj.recreate(model, source.variable, value);
    });
  }

  static buildInputModel(spec: FunctionType, model: any) {
    return FunctionExecutor.buildModelFromConnectors(spec.inputs, model);
  }

  static buildModelFromConnectors(
    connectors: FunConnectorType[],
    model: any,
  ): { [key: string]: any } {
    // Each value is a copy, so the function cannot change the model or the spec
    const result: { [key: string]: any } = {};
    connectors.forEach(({ name, source }) => {
      result[name] = structuredClone(resolveDynamicVariable(source, model));
    });
    return result;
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
