import { describe, it, expect } from "vitest";

import type { FunctionType } from "../../../../src/objects/variables/functions/FunctionType.js";
import { FunIncrement } from "../../../../src/objects/variables/functions/miscelaneous/FunIncrement.js";
import type { DynamicVariableRef } from "../../../../src/objects/variables/types/DynamicVariables.js";

// Reference to a value at a path inside the model
function v(variable: string): DynamicVariableRef {
    return { type: "VAR", variable, constant: null };
}

// Constant value
function c(constant: any): DynamicVariableRef {
    return { type: "CONS", variable: "", constant };
}

// The spec of FunIncrement with its "in" and "out" connectors wired to the given sources
function wired(input: DynamicVariableRef, output: DynamicVariableRef): FunctionType {
    const spec = new FunIncrement().getFunctionSpec();
    spec.inputs[0]!.source = input;
    spec.outputs[0]!.source = output;
    return spec;
}

describe("FunIncrement", () => {
    it("declares one input 'in' and one output 'out'", () => {
        const spec = new FunIncrement().getFunctionSpec();
        expect(spec.name).toBe("increment");
        expect(spec.inputs.map((item) => item.name)).toEqual(["in"]);
        expect(spec.outputs.map((item) => item.name)).toEqual(["out"]);
    });

    it.each([
        [0, 1],
        [5, 6],
        [-1, 0],
        [2.5, 3.5],
    ])("returns %s + 1 = %s as 'out'", async (input, expected) => {
        await expect(new FunIncrement().internalExecute({ in: input })).resolves.toEqual({ out: expected });
    });

    it.each([
        ["NaN", NaN],
        ["a numeric string", "5"],
        ["null", null],
        ["undefined", undefined],
        ["an object", { n: 1 }],
    ])("returns 0 for %s", async (_label, input) => {
        await expect(new FunIncrement().internalExecute({ in: input })).resolves.toEqual({ out: 0 });
    });

    it("increments a variable in place", async () => {
        const model: any = { counter: 41 };
        await new FunIncrement().execute(wired(v("counter"), v("counter")), model);
        expect(model.counter).toBe(42);
    });

    it("writes the increment of a constant into another variable", async () => {
        const model: any = {};
        await new FunIncrement().execute(wired(c(9), v("stats.total")), model);
        expect(model).toEqual({ stats: { total: 10 } });
    });

    it("writes 0 when the input variable does not exist", async () => {
        const model: any = {};
        await new FunIncrement().execute(wired(v("missing"), v("counter")), model);
        expect(model.counter).toBe(0);
    });
});
