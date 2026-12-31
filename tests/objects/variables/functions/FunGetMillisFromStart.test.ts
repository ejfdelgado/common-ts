import { describe, it, expect } from "vitest";

import { FlowCanvasExecution } from "../../../../src/objects/flow/FlowCanvasExecution.js";
import type { SimpleStateRunner } from "../../../../src/objects/flow/types.js";
import { resolveDynamicVariableAsync } from "../../../../src/objects/variables/dynamic-variable-tools.js";
import { FunGetMillisFromStart } from "../../../../src/objects/variables/functions/miscelaneous/FunGetMillisFromStart.js";
import type { DynamicVariableRef } from "../../../../src/objects/variables/types/DynamicVariables.js";

// A runner that has played the given time
function runnerAt(millis: number): SimpleStateRunner {
    return {
        start: async () => {},
        pause: async () => {},
        stop: async () => {},
        getMillisFromStart: () => millis,
        subscribeRunner: () => () => {},
        readExecutionContextPath: () => undefined,
        writeExecutionContextPath: () => {},
        destroyExecutionContextPath: () => {},
        readFunctionContextPath: () => undefined,
        writeFunctionContextPath: () => {},
        destroyFunctionContextPath: () => {},
    };
}

const ref: DynamicVariableRef = {
    type: "FUN",
    variable: "",
    constant: null,
    func: { name: "getMillisFromStart", inputs: [], outputs: [] },
};
const find = () => new FunGetMillisFromStart();

describe("FunGetMillisFromStart", () => {
    it("declares no inputs and one number output 'out'", () => {
        const spec = new FunGetMillisFromStart().getFunctionSpec();
        expect(spec.name).toBe("getMillisFromStart");
        expect(spec.inputs).toEqual([]);
        expect(spec.outputs.map((item) => [item.name, item.valueType])).toEqual([["out", "number"]]);
    });

    it("is registered on every canvas", () => {
        expect(new FlowCanvasExecution().getFunctionExecutor("getMillisFromStart")).toBeInstanceOf(FunGetMillisFromStart);
    });

    it("writes the time played by the runner into a variable of the model", async () => {
        const spec = new FunGetMillisFromStart().getFunctionSpec();
        spec.outputs[0]!.source = { type: "VAR", variable: "run.elapsed", constant: null };
        const model: any = { other: true };
        await new FunGetMillisFromStart().execute(spec, model, runnerAt(1500));
        expect(model).toEqual({ other: true, run: { elapsed: 1500 } });
    });

    it("is a value: the time of the given runner, or 0 without one", async () => {
        expect(await resolveDynamicVariableAsync(ref, {}, find, runnerAt(1500))).toBe(1500);
        expect(await resolveDynamicVariableAsync(ref, {}, find)).toBe(0);
    });
});
