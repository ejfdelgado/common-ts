import { describe, it, expect } from "vitest";

import type { FlowEmitter } from "../../../../src/objects/flow/FlowCanvasExecution.js";
import type { FunctionType } from "../../../../src/objects/variables/functions/FunctionType.js";
import { FunEmit } from "../../../../src/objects/variables/functions/miscelaneous/FunEmit.js";
import type { DynamicVariableRef } from "../../../../src/objects/variables/types/DynamicVariables.js";

// Reference to a value at a path inside the model
function v(variable: string): DynamicVariableRef {
    return { type: "VAR", variable, constant: null };
}

// Constant value
function c(constant: any): DynamicVariableRef {
    return { type: "CONS", variable: "", constant };
}

// Records every emit call
class FakeEmitter implements FlowEmitter {
    calls: [string, any][] = [];
    emit(name: string, data: any): void {
        this.calls.push([name, data]);
    }
}

// The spec of FunEmit with its "name" and "data" connectors wired to the given sources
function wired(name: DynamicVariableRef, data: DynamicVariableRef): FunctionType {
    const spec = new FunEmit(new FakeEmitter()).getFunctionSpec();
    spec.inputs[0]!.source = name;
    spec.inputs[1]!.source = data;
    return spec;
}

describe("FunEmit", () => {
    it("declares the inputs 'name' and 'data' and no outputs", () => {
        const spec = new FunEmit(new FakeEmitter()).getFunctionSpec();
        expect(spec.name).toBe("emit");
        expect(spec.inputs.map((item) => item.name)).toEqual(["name", "data"]);
        expect(spec.outputs).toEqual([]);
    });

    it("emits the name and the data, and returns no outputs", async () => {
        const emitter = new FakeEmitter();
        const fun = new FunEmit(emitter);
        await expect(fun.internalExecute({ name: "tick", data: { n: 1 } })).resolves.toEqual({});
        // data is optional
        await fun.internalExecute({ name: "ping" });
        expect(emitter.calls).toEqual([
            ["tick", { n: 1 }],
            ["ping", undefined],
        ]);
    });

    it.each([
        ["null, the spec's default", null],
        ["missing", undefined],
        ["empty", ""],
        ["a number", 5],
    ])("throws without emitting when the name is %s", async (_label, name) => {
        const emitter = new FakeEmitter();
        await expect(new FunEmit(emitter).internalExecute({ name, data: 1 })).rejects.toThrow(
            "emit needs a non-empty name",
        );
        expect(emitter.calls).toEqual([]);
    });

    it("emits a copy of a value of the model", async () => {
        const emitter = new FakeEmitter();
        const model: any = { user: { name: "Ana" } };
        await new FunEmit(emitter).execute(wired(c("saved"), v("user")), model);
        expect(emitter.calls).toEqual([["saved", { name: "Ana" }]]);

        emitter.calls[0]![1].name = "changed";
        expect(model).toEqual({ user: { name: "Ana" } });
    });
});
