import type { DynamicVariableRef } from "../types/DynamicVariables.js";
import { resolveDynamicVariable } from "../dynamic-variable-tools.js";
import { SimpleObj } from "../../SimpleObj.js";

// What a connector holds, named as the comparable families: "list" is an
// array, "object" any other non-null object, "any" accepts every value
export type FunValueType =
  | "any"
  | "number"
  | "string"
  | "boolean"
  | "list"
  | "object";

export const FUN_VALUE_TYPES: FunValueType[] = [
  "any",
  "number",
  "string",
  "boolean",
  "list",
  "object",
];

export interface FunConnectorType {
  name: string;
  source: DynamicVariableRef;
  // The fields below describe the connectors of a function's spec
  // (getFunctionSpec), for editors and for the checks of the engine. They
  // are ignored on the connectors of a node's executions.
  description?: string;
  // What the value must be. Checked for inputs when the function runs.
  // Missing means "any".
  valueType?: FunValueType;
  // Inputs only: the function can't run without a value. null and undefined
  // are no value.
  required?: boolean;
  // Inputs only: the value of an input that has none (null or undefined).
  // Must be plain data.
  defaultValue?: any;
}

export interface FunctionType {
  name: string;
  description?: string;
  inputs: FunConnectorType[];
  outputs: FunConnectorType[];
}

// null and undefined are no value
export function hasValue(value: any): boolean {
  return value !== undefined && value !== null;
}

// Type of a value, named as FunValueType when it is one of them (e.g.
// "list" for an array), or as typeof otherwise (e.g. "function")
export function valueTypeOf(value: any): string {
  if (Array.isArray(value)) {
    return "list";
  }
  return value === null ? "null" : typeof value;
}

// true when the value is of the given type. A missing type is "any".
export function matchesValueType(
  type: FunValueType | undefined,
  value: any,
): boolean {
  return !type || type == "any" || valueTypeOf(value) == type;
}

export abstract class FunctionExecutor {
  abstract internalExecute(data: any): Promise<any>;

  abstract getFunctionSpec(): FunctionType;

  async execute(spec: FunctionType, model: any): Promise<void> {
    const inputModel = FunctionExecutor.buildInputModel(spec, model);
    this.prepareInputs(inputModel);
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

  // Applies the contract of the inputs of getFunctionSpec(), so
  // internalExecute can rely on it: an input without value (null or
  // undefined) gets a copy of its defaultValue. Then it throws if a required
  // input still has no value, or a value doesn't match its valueType.
  prepareInputs(data: { [key: string]: any }): void {
    const own = this.getFunctionSpec();
    for (const input of own.inputs) {
      let value = data[input.name];
      if (!hasValue(value) && hasValue(input.defaultValue)) {
        value = structuredClone(input.defaultValue);
        data[input.name] = value;
      }
      if (!hasValue(value)) {
        if (input.required) {
          throw new Error(`${own.name} needs a value for its input ${input.name}`);
        }
        continue;
      }
      if (!matchesValueType(input.valueType, value)) {
        throw new Error(
          `Input ${input.name} of ${own.name} must be ${input.valueType}, got ${valueTypeOf(value)}`,
        );
      }
    }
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