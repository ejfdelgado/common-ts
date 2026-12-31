import type { DynamicVariableRef } from "../types/DynamicVariables.js";
import {
  resolveDynamicVariable,
  resolveDynamicVariableAsync,
} from "../dynamic-variable-tools.js";
import { SimpleObj } from "../../SimpleObj.js";
import type { SimpleStateRunner } from "../../flow/types.js";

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

// Finds the executor registered with a name, to run the functions used as
// values (type FUN)
export type FunctionLookup = (name: string) => FunctionExecutor | undefined;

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
  // executionId identifies the run of the node, or the evaluation of the arrow,
  // that calls the function: it is the same while the node fails or the arrow
  // is false. functionId is executionId followed by the place of the function
  // in that node or arrow (e.g. "7.0", or "7.0.a.1"), so each function has its
  // own, the same each time it is called with that executionId. Without a flow
  // executionId is 0.
  abstract internalExecute(
    data: any,
    runner: SimpleStateRunner,
    executionId: number,
    functionId: string,
  ): Promise<any>;

  abstract getFunctionSpec(): FunctionType;

  // Runs the function and writes its outputs in the model. findFunction is
  // only needed when an input is a FUN. For the ids see internalExecute.
  // onWritten is called right after writing the outputs: when the promise
  // resolves, other functions may have run since then.
  async execute(
    spec: FunctionType,
    model: any,
    runner: SimpleStateRunner,
    findFunction?: FunctionLookup,
    executionId: number = 0,
    functionId: string = `${executionId}`,
    onWritten?: () => void,
  ): Promise<void> {
    const response = await this.run(
      spec,
      model,
      runner,
      findFunction,
      executionId,
      functionId,
    );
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
    onWritten?.();
  }

  // Runs the function as a value: returns its first output, and writes nothing
  // in the model. It is the first one of spec.outputs, or of
  // getFunctionSpec() when spec has none. Throws if the function has no
  // outputs. For the ids see internalExecute.
  async evaluate(
    spec: FunctionType,
    model: any,
    runner: SimpleStateRunner,
    findFunction?: FunctionLookup,
    executionId: number = 0,
    functionId: string = `${executionId}`,
  ): Promise<any> {
    const output = this.valueOutput(spec);
    if (output === undefined) {
      throw new Error(
        `${spec.name} has no outputs, so it can't be used as a value`,
      );
    }
    const response = await this.run(
      spec,
      model,
      runner,
      findFunction,
      executionId,
      functionId,
    );
    return response?.[output];
  }

  // Name of the output evaluate() returns, undefined if there is none
  valueOutput(spec: FunctionType): string | undefined {
    return (spec.outputs?.[0] ?? this.getFunctionSpec().outputs[0])?.name;
  }

  // The FUN inputs are run first, in order, and passed on as constants. Their
  // function ids are the one of this function followed by the input's index.
  private async run(
    spec: FunctionType,
    model: any,
    runner: SimpleStateRunner,
    findFunction: FunctionLookup | undefined,
    executionId: number,
    functionId: string,
  ): Promise<any> {
    const inputs: FunConnectorType[] = [];
    for (const [i, input] of spec.inputs.entries()) {
      if (input.source?.type !== "FUN") {
        inputs.push(input);
        continue;
      }
      const constant = await resolveDynamicVariableAsync(
        input.source,
        model,
        findFunction,
        runner,
        executionId,
        `${functionId}.${i}`,
      );
      inputs.push({
        ...input,
        source: { type: "CONS", constant, variable: "" },
      });
    }
    const inputModel = FunctionExecutor.buildInputModel(
      { ...spec, inputs },
      model,
    );
    this.prepareInputs(inputModel);
    return this.internalExecute(inputModel, runner, executionId, functionId);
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
          throw new Error(
            `${own.name} needs a value for its input ${input.name}`,
          );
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

  // Synchronous, so a FUN connector gives undefined: run() resolves them before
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
