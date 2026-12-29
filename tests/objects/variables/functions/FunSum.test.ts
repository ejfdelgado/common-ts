import { describe, it, expect } from "vitest";

import type { FunctionType } from "../../../../src/objects/variables/functions/FunctionType.js";
import { FunSum } from "../../../../src/objects/variables/functions/miscelaneous/FunSum.js";
import type { DynamicVariableRef } from "../../../../src/objects/variables/types/DynamicVariables.js";

// Reference to a value at a path inside the model
function v(variable: string): DynamicVariableRef {
    return { type: "VAR", variable, constant: null };
}

// Constant value
function c(constant: any): DynamicVariableRef {
    return { type: "CONS", variable: "", constant };
}

// The spec of FunSum with its connectors wired to the given sources
function wired(in1: DynamicVariableRef, in2: DynamicVariableRef, output: DynamicVariableRef): FunctionType {
    const spec = new FunSum().getFunctionSpec();
    spec.inputs[0]!.source = in1;
    spec.inputs[1]!.source = in2;
    spec.outputs[0]!.source = output;
    return spec;
}

describe("FunSum", () => {
    it("declares the inputs 'in1' and 'in2' and one output 'out'", () => {
        const spec = new FunSum().getFunctionSpec();
        expect(spec.name).toBe("sum");
        expect(spec.inputs.map((item) => item.name)).toEqual(["in1", "in2"]);
        expect(spec.outputs.map((item) => item.name)).toEqual(["out"]);
    });

    it.each([
        [2, 3, 5],
        [0, 0, 0],
        [-4, 1, -3],
        [1.5, 2.25, 3.75],
    ])("returns %s + %s = %s as 'out'", async (in1, in2, expected) => {
        await expect(new FunSum().internalExecute({ in1, in2 })).resolves.toEqual({ out: expected });
    });

    it.each([
        ["NaN", NaN],
        ["a numeric string", "5"],
        ["null", null],
        ["undefined", undefined],
    ])("counts %s as 0, on either side", async (_label, value) => {
        await expect(new FunSum().internalExecute({ in1: value, in2: 7 })).resolves.toEqual({ out: 7 });
        await expect(new FunSum().internalExecute({ in1: 7, in2: value })).resolves.toEqual({ out: 7 });
    });

    it("adds to a variable in place", async () => {
        const model: any = { total: 40 };
        await new FunSum().execute(wired(v("total"), c(2), v("total")), model);
        expect(model).toEqual({ total: 42 });
    });

    it("counts a variable that does not exist as 0", async () => {
        const model: any = { a: 3 };
        await new FunSum().execute(wired(v("a"), v("missing"), v("total")), model);
        expect(model).toEqual({ a: 3, total: 3 });
    });

    it("fails instead of joining texts", async () => {
        const model: any = { a: "1" };
        await expect(new FunSum().execute(wired(v("a"), c(2), v("total")), model)).rejects.toThrow(
            "Input in1 of sum must be number, got string",
        );
        expect(model).toEqual({ a: "1" });
    });
});
