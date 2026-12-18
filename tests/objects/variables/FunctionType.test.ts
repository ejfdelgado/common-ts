import { describe, it, expect } from "vitest";

import {
    FunctionExecutor,
    matchesValueType,
    valueTypeOf,
    type FunConnectorType,
    type FunctionType,
    type FunValueType,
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

// Records the inputs it receives. Its spec declares a contract for each input.
class FunPlan extends FunctionExecutor {
    received: any[] = [];

    async internalExecute(data: any): Promise<any> {
        this.received.push(data);
        return {};
    }

    getFunctionSpec(): FunctionType {
        return {
            name: "plan",
            inputs: [
                { name: "count", valueType: "number", required: true, source: c(null) },
                { name: "label", valueType: "string", defaultValue: "none", source: c(null) },
                { name: "tags", valueType: "list", defaultValue: ["new"], source: c(null) },
                { name: "extra", source: c(null) },
            ],
            outputs: [],
        };
    }
}

function planSpec(...inputs: FunConnectorType[]): FunctionType {
    return { name: "plan", inputs, outputs: [] };
}

describe("FunctionExecutor input contract", () => {
    it("gives an input without value a copy of its default value", async () => {
        const fun = new FunPlan();
        // label is left out and tags is a constant null
        await fun.execute(planSpec(con("count", c(1)), con("tags", c(null))), {});
        expect(fun.received).toEqual([{ count: 1, label: "none", tags: ["new"] }]);

        // A copy: changing it doesn't change the next default
        fun.received[0].tags.push("changed");
        await fun.execute(planSpec(con("count", c(2))), {});
        expect(fun.received[1]).toEqual({ count: 2, label: "none", tags: ["new"] });
    });

    it.each([
        ["left out", planSpec()],
        ["a constant null", planSpec(con("count", c(null)))],
        ["a variable with no value", planSpec(con("count", v("missing")))],
    ])("fails when a required input is %s, without running", async (_label, spec) => {
        const fun = new FunPlan();
        await expect(fun.execute(spec, {})).rejects.toThrow("plan needs a value for its input count");
        expect(fun.received).toEqual([]);
    });

    it.each([
        [planSpec(con("count", c("5"))), "Input count of plan must be number, got string"],
        [planSpec(con("count", v("list"))), "Input count of plan must be number, got list"],
        [planSpec(con("count", c(1)), con("label", c(3))), "Input label of plan must be string, got number"],
        [planSpec(con("count", c(1)), con("tags", c({}))), "Input tags of plan must be list, got object"],
    ])("fails when an input doesn't match its valueType (%#)", async (spec, message) => {
        const fun = new FunPlan();
        await expect(fun.execute(spec, { list: [1] })).rejects.toThrow(message);
        expect(fun.received).toEqual([]);
    });

    it("accepts matching values, and any value for an input without valueType", async () => {
        const fun = new FunPlan();
        const model = { n: 2, things: ["a"], extra: { deep: [1] } };
        await fun.execute(
            planSpec(con("count", v("n")), con("label", c("x")), con("tags", v("things")), con("extra", v("extra"))),
            model,
        );
        expect(fun.received).toEqual([{ count: 2, label: "x", tags: ["a"], extra: { deep: [1] } }]);
    });
});

describe("value types", () => {
    it.each<[FunValueType, any, boolean]>([
        ["any", null, true],
        ["any", () => 1, true],
        ["number", 1.5, true],
        ["number", "1", false],
        ["string", "", true],
        ["boolean", false, true],
        ["boolean", 0, false],
        ["list", [], true],
        ["list", {}, false],
        ["object", {}, true],
        ["object", [], false],
        ["object", null, false],
    ])("%s matches %o: %s", (type, value, expected) => {
        expect(matchesValueType(type, value)).toBe(expected);
    });

    it("names the type of a value", () => {
        expect([[], {}, null, 1, "a", true, undefined].map(valueTypeOf)).toEqual([
            "list",
            "object",
            "null",
            "number",
            "string",
            "boolean",
            "undefined",
        ]);
    });
});
