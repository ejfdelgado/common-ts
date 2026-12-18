import { describe, it, expect } from "vitest";

import type { FunctionType } from "../../../../src/objects/variables/functions/FunctionType.js";
import { FunAssign } from "../../../../src/objects/variables/functions/miscelaneous/FunAssign.js";
import type { DynamicVariableRef } from "../../../../src/objects/variables/types/DynamicVariables.js";

// Reference to a value at a path inside the model
function v(variable: string): DynamicVariableRef {
    return { type: "VAR", variable, constant: null };
}

// Constant value
function c(constant: any): DynamicVariableRef {
    return { type: "CONS", variable: "", constant };
}

// The spec of FunAssign with its "in" and "out" connectors wired to the given sources
function wired(input: DynamicVariableRef, output: DynamicVariableRef): FunctionType {
    const spec = new FunAssign().getFunctionSpec();
    spec.inputs[0]!.source = input;
    spec.outputs[0]!.source = output;
    return spec;
}

describe("FunAssign", () => {
    it("declares one input 'in' and one output 'out'", () => {
        const spec = new FunAssign().getFunctionSpec();
        expect(spec.name).toBe("assign");
        expect(spec.inputs.map((item) => item.name)).toEqual(["in"]);
        expect(spec.outputs.map((item) => item.name)).toEqual(["out"]);
    });

    it("returns its input as 'out'", async () => {
        const value = { a: [1, 2] };
        await expect(new FunAssign().internalExecute({ in: value })).resolves.toEqual({ out: value });
        await expect(new FunAssign().internalExecute({})).resolves.toEqual({ out: undefined });
    });

    it("copies a variable into another variable", async () => {
        const model: any = { user: { name: "Ana" } };
        await new FunAssign().execute(wired(v("user.name"), v("copy.name")), model);
        expect(model).toEqual({ user: { name: "Ana" }, copy: { name: "Ana" } });
    });

    it("assigns a constant to a variable", async () => {
        const model: any = { counter: 7 };
        await new FunAssign().execute(wired(c(0), v("counter")), model);
        expect(model.counter).toBe(0);
    });

    it("assigns a copy, not the same object", async () => {
        const model: any = { a: { list: [1] } };
        await new FunAssign().execute(wired(v("a"), v("b")), model);
        model.b.list.push(2);
        expect(model.a.list).toEqual([1]);
    });

    it("leaves the model unchanged when the output is the spec's CONS default", async () => {
        const model: any = { a: 1 };
        const spec = new FunAssign().getFunctionSpec();
        spec.inputs[0]!.source = v("a");
        await new FunAssign().execute(spec, model);
        expect(model).toEqual({ a: 1 });
    });
});
