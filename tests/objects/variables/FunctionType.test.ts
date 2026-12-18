import { describe, it, expect } from "vitest";

import {
    FunctionExecutor,
    type FunConnectorType,
    type FunctionType,
} from "../../../src/objects/variables/functions/FunctionType.js";
import { FunAssign } from "../../../src/objects/variables/functions/miscelaneous/FunAssign.js";
import type { DynamicVariableRef } from "../../../src/objects/variables/types/DynamicVariables.js";

// Reference to a value at a path inside the model
function v(variable: string): DynamicVariableRef {
    return { type: "VAR", variable, constant: null };
}

// Constant value
function c(constant: any): DynamicVariableRef {
    return { type: "CONS", variable: "", constant };
}

function con(name: string, source: DynamicVariableRef): FunConnectorType {
    return { name, source };
}

function assignSpec(input: DynamicVariableRef, output: DynamicVariableRef): FunctionType {
    return { name: "assign", inputs: [con("in", input)], outputs: [con("out", output)] };
}

describe("FunctionExecutor.buildModelFromConnectors", () => {
    it("reads variables and constants by connector name", () => {
        const model = { user: { name: "Ana", tags: ["a", "b"] } };
        const result = FunctionExecutor.buildModelFromConnectors(
            [con("name", v("user.name")), con("second", v("user.tags.1")), con("k", c(5))],
            model,
        );
        expect(result).toEqual({ name: "Ana", second: "b", k: 5 });
    });

    it("gives undefined for a missing path or an empty variable", () => {
        const result = FunctionExecutor.buildModelFromConnectors(
            [con("missing", v("user.age")), con("empty", v(""))],
            { user: {} },
        );
        expect(result).toEqual({ missing: undefined, empty: undefined });
        expect("missing" in result).toBe(true);
    });

    it("returns copies that do not share references with the model or the spec", () => {
        const model = { user: { address: { city: "Bogota" } } };
        const constant = { list: [1, 2] };
        const result = FunctionExecutor.buildModelFromConnectors(
            [con("address", v("user.address")), con("k", c(constant))],
            model,
        );
        result.address.city = "Cali";
        result.k.list.push(3);
        expect(model.user.address.city).toBe("Bogota");
        expect(constant.list).toEqual([1, 2]);
    });

    it("returns an empty object for no connectors", () => {
        expect(FunctionExecutor.buildModelFromConnectors([], {})).toEqual({});
    });
});

describe("FunctionExecutor.execute", () => {
    it("assigns a variable to another variable", async () => {
        const model: any = { a: { value: 1 } };
        await new FunAssign().execute(assignSpec(v("a.value"), v("b")), model);
        expect(model).toEqual({ a: { value: 1 }, b: 1 });
    });

    it("assigns a constant and creates the missing parents of the path", async () => {
        const model: any = {};
        await new FunAssign().execute(assignSpec(c("x"), v("deep.path.value")), model);
        expect(model).toEqual({ deep: { path: { value: "x" } } });
    });

    it("does not share the assigned object with its source", async () => {
        const model: any = { a: { list: [1] } };
        await new FunAssign().execute(assignSpec(v("a"), v("b")), model);
        model.b.list.push(2);
        expect(model.a.list).toEqual([1]);
    });

    it("ignores CONS outputs and outputs without a path", async () => {
        const model: any = { a: 1 };
        await new FunAssign().execute(assignSpec(v("a"), c("ignored")), model);
        await new FunAssign().execute(assignSpec(v("a"), v("")), model);
        expect(model).toEqual({ a: 1 });
    });

    it("assigns undefined when the function does not return the output", async () => {
        class FunEmpty extends FunctionExecutor {
            async internalExecute(): Promise<any> {
                return undefined;
            }
            getFunctionSpec(): FunctionType {
                return assignSpec(c(null), c(null));
            }
        }
        const model: any = { b: 2 };
        await new FunEmpty().execute(assignSpec(c(1), v("b")), model);
        expect(model.b).toBeUndefined();
    });
});
