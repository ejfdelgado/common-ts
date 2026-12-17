import { describe, it, expect } from "vitest";

import { evaluateCompositeCondition } from "../../../src/objects/variables/dynamic-variable-tools.js";
import type {
    CompositeConditionDataType,
    ConditionType,
    DynamicVariableRef,
    GroupConditionDataType,
    LeafConditionDataType,
} from "../../../src/objects/variables/types/DynamicVariables.js";

// Reference to a value at a path inside the json
function v(variable: string): DynamicVariableRef {
    return { type: "VAR", variable, constant: null };
}

// Constant value
function c(constant: any): DynamicVariableRef {
    return { type: "CONS", variable: "", constant };
}

function leaf(a: DynamicVariableRef, type: ConditionType, b: DynamicVariableRef, negated?: boolean): LeafConditionDataType {
    return negated === undefined ? { kind: "LEAF", a, type, b } : { kind: "LEAF", a, type, b, negated };
}

function and(...list: CompositeConditionDataType[]): GroupConditionDataType {
    return { kind: "GROUP", operator: "AND", list };
}

function or(...list: CompositeConditionDataType[]): GroupConditionDataType {
    return { kind: "GROUP", operator: "OR", list };
}

function not(group: GroupConditionDataType): GroupConditionDataType {
    return { ...group, negated: true };
}

const json = {
    user: {
        age: 30,
        name: "Edgar Delgado",
        active: true,
        tags: ["admin", "dev"],
    },
};

// Leaves with a known result against json
const T = leaf(v("user.age"), ">", c(18));
const F = leaf(v("user.age"), "<", c(18));
const T2 = leaf(v("user.name"), "STARTS_WITH", c("edg"));
const F2 = leaf(v("user.tags"), "CONTAINS", c("guest"));

describe("evaluateCompositeCondition", () => {
    describe("leaf", () => {
        it("evaluates like evaluateCondition", () => {
            expect(evaluateCompositeCondition(T, json)).toBe(true);
            expect(evaluateCompositeCondition(F, json)).toBe(false);
        });

        it("negated leaf", () => {
            expect(evaluateCompositeCondition(leaf(v("user.age"), ">", c(18), true), json)).toBe(false);
        });
    });

    describe("AND group", () => {
        it("true when every item is true", () => {
            expect(evaluateCompositeCondition(and(T, T2), json)).toBe(true);
        });

        it("false when one item is false", () => {
            expect(evaluateCompositeCondition(and(T, F, T2), json)).toBe(false);
        });

        it("single item", () => {
            expect(evaluateCompositeCondition(and(T), json)).toBe(true);
            expect(evaluateCompositeCondition(and(F), json)).toBe(false);
        });
    });

    describe("OR group", () => {
        it("true when one item is true", () => {
            expect(evaluateCompositeCondition(or(F, F2, T), json)).toBe(true);
        });

        it("false when every item is false", () => {
            expect(evaluateCompositeCondition(or(F, F2), json)).toBe(false);
        });
    });

    describe("negated group", () => {
        it("NOT (true AND true) is false", () => {
            expect(evaluateCompositeCondition(not(and(T, T2)), json)).toBe(false);
        });

        it("NOT (false OR false) is true", () => {
            expect(evaluateCompositeCondition(not(or(F, F2)), json)).toBe(true);
        });

        it("negated false behaves as not negated", () => {
            expect(evaluateCompositeCondition({ ...and(T, T2), negated: false }, json)).toBe(true);
        });
    });

    describe("nested groups", () => {
        it("(F OR T) AND NOT (T AND F) is true", () => {
            expect(evaluateCompositeCondition(and(or(F, T), not(and(T, F))), json)).toBe(true);
        });

        it("(F OR F2) AND T is false", () => {
            expect(evaluateCompositeCondition(and(or(F, F2), T), json)).toBe(false);
        });

        it("F OR (T AND (F2 OR T2)) is true", () => {
            expect(evaluateCompositeCondition(or(F, and(T, or(F2, T2))), json)).toBe(true);
        });

        it("deeply nested negations", () => {
            // NOT (NOT (NOT (T))) -> false
            expect(evaluateCompositeCondition(not(and(not(and(not(and(T)))))), json)).toBe(false);
        });

        it("leaves and groups mixed in one list", () => {
            expect(evaluateCompositeCondition(and(T, or(F, T2), leaf(v("user.active"), "==", c(true))), json)).toBe(true);
        });
    });

    describe("short circuit", () => {
        // json whose "spy" value counts how many times it is read
        function spyJson() {
            const state = { reads: 0 };
            const data = {
                user: json.user,
                get spy() {
                    state.reads++;
                    return 1;
                },
            };
            return { state, data };
        }
        const readsSpy = leaf(v("spy"), "==", c(1));

        it("AND stops at the first false item", () => {
            const { state, data } = spyJson();
            expect(evaluateCompositeCondition(and(F, readsSpy), data)).toBe(false);
            expect(state.reads).toBe(0);
        });

        it("OR stops at the first true item", () => {
            const { state, data } = spyJson();
            expect(evaluateCompositeCondition(or(T, readsSpy), data)).toBe(true);
            expect(state.reads).toBe(0);
        });

        it("later items are evaluated when needed", () => {
            const { state, data } = spyJson();
            expect(evaluateCompositeCondition(and(T, readsSpy), data)).toBe(true);
            expect(state.reads).toBe(1);
        });
    });

    describe("empty groups", () => {
        it("empty AND is true", () => {
            expect(evaluateCompositeCondition(and(), json)).toBe(true);
        });

        it("empty OR is false", () => {
            expect(evaluateCompositeCondition(or(), json)).toBe(false);
        });

        it("negated empty groups", () => {
            expect(evaluateCompositeCondition(not(and()), json)).toBe(false);
            expect(evaluateCompositeCondition(not(or()), json)).toBe(true);
        });

        it("missing list behaves as an empty list", () => {
            const noList = { kind: "GROUP", operator: "AND" } as unknown as CompositeConditionDataType;
            expect(evaluateCompositeCondition(noList, json)).toBe(true);
        });
    });

    describe("invalid input", () => {
        it("null or undefined node is false", () => {
            expect(evaluateCompositeCondition(null, json)).toBe(false);
            expect(evaluateCompositeCondition(undefined, json)).toBe(false);
        });

        it("null item inside a group is false", () => {
            const withNull = or(F, null as unknown as CompositeConditionDataType);
            expect(evaluateCompositeCondition(withNull, json)).toBe(false);
            expect(evaluateCompositeCondition(and(T, null as unknown as CompositeConditionDataType), json)).toBe(false);
        });

        it("unknown operator is false, even when negated", () => {
            const xor = { kind: "GROUP", operator: "XOR", negated: true, list: [T] } as unknown as CompositeConditionDataType;
            expect(evaluateCompositeCondition(xor, json)).toBe(false);
        });

        it("unknown kind is false", () => {
            const other = { kind: "OTHER", a: c(1), type: "==", b: c(1) } as unknown as CompositeConditionDataType;
            expect(evaluateCompositeCondition(other, json)).toBe(false);
        });
    });
});
