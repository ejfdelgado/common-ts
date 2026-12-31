import type { FlowEmitter, SimpleStateRunner } from "../../../flow/types.js";
import { FunctionExecutor, type FunctionType } from "../FunctionType.js";

export class FunEmit extends FunctionExecutor {
  emitter: FlowEmitter;
  constructor(emitter: FlowEmitter) {
    super();
    this.emitter = emitter;
  }

  // Throws when name is not a non-empty string, so a flow with a missing
  // event name fails the node instead of emitting a nameless event
  async internalExecute(
    data: any,
    runner: SimpleStateRunner,
    executionId: number,
    functionId: string,
  ): Promise<any> {
    const name = data.name;
    if (typeof name != "string" || !name) {
      throw new Error(`emit needs a non-empty name, got ${JSON.stringify(name)}`);
    }
    this.emitter.emit(name, data.data);
    return {};
  }

  getFunctionSpec(): FunctionType {
    return {
      name: "emit",
      description: "Emit an event with the given name and optional data",
      inputs: [
        {
          name: "name",
          description: "Name of the event",
          valueType: "string",
          required: true,
          source: {
            type: "CONS",
            constant: null,
            variable: "null",
          },
        },
        {
          name: "data",
          description: "Data sent to the listeners, plain data",
          valueType: "any",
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
