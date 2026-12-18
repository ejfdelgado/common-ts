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

function group(...list: CompositeConditionDataType[]): GroupConditionDataType {
    return { kind: "GROUP", list };
}

function not(g: GroupConditionDataType): GroupConditionDataType {
    return { ...g, negated: true };
}

// The item joined to the previous one with AND / OR
function and<T extends CompositeConditionDataType>(item: T): T {
    return { ...item, operator: "AND" };
}

function or<T extends CompositeConditionDataType>(item: T): T {
    return { ...item, operator: "OR" };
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

        it("operator of the root is ignored", () => {
            expect(evaluateCompositeCondition(or(T), json)).toBe(true);
            expect(evaluateCompositeCondition(or(F), json)).toBe(false);
        });
    });

    describe("AND", () => {
        it("true when every item is true", () => {
            expect(evaluateCompositeCondition(group(T, and(T2)), json)).toBe(true);
        });

        it("false when one item is false", () => {
            expect(evaluateCompositeCondition(group(T, and(F), and(T2)), json)).toBe(false);
        });

        it("missing operator means AND", () => {
            expect(evaluateCompositeCondition(group(T, T2), json)).toBe(true);
            expect(evaluateCompositeCondition(group(T, F), json)).toBe(false);
        });

        it("single item", () => {
            expect(evaluateCompositeCondition(group(T), json)).toBe(true);
            expect(evaluateCompositeCondition(group(F), json)).toBe(false);
        });
    });

    describe("OR", () => {
        it("true when one item is true", () => {
            expect(evaluateCompositeCondition(group(F, or(F2), or(T)), json)).toBe(true);
        });

        it("false when every item is false", () => {
            expect(evaluateCompositeCondition(group(F, or(F2)), json)).toBe(false);
        });

        it("operator of the first item is ignored", () => {
            expect(evaluateCompositeCondition(group(or(F), and(T)), json)).toBe(false);
            expect(evaluateCompositeCondition(group(and(T), or(F)), json)).toBe(true);
        });
    });

    describe("AND before OR", () => {
        const cases: [string, GroupConditionDataType, boolean][] = [
            // Left to right would give (T OR F) AND F = false
            ["T OR F AND F is T OR (F AND F)", group(T, or(F), and(F2)), true],
            // Left to right would give (F AND T) OR T = true, same result: both readings agree
            ["F AND T OR T is (F AND T) OR T", group(F, and(T), or(T2)), true],
            ["F AND T OR F AND T is false", group(F, and(T), or(F2), and(T2)), false],
            ["F AND T OR T AND T is true", group(F, and(T), or(T2), and(T)), true],
            ["T AND F OR F is false", group(T, and(F), or(F2)), false],
        ];
        for (const [name, condition, expected] of cases) {
            it(`${name} -> ${expected}`, () => {
                expect(evaluateCompositeCondition(condition, json)).toBe(expected);
            });
        }
    });

    describe("negated group", () => {
        it("NOT (T AND T) is false", () => {
            expect(evaluateCompositeCondition(not(group(T, and(T2))), json)).toBe(false);
        });

        it("NOT (F OR F) is true", () => {
            expect(evaluateCompositeCondition(not(group(F, or(F2))), json)).toBe(true);
        });

        it("negated false behaves as not negated", () => {
            expect(evaluateCompositeCondition({ ...group(T, and(T2)), negated: false }, json)).toBe(true);
        });
    });

    describe("nested groups", () => {
        it("(F OR T) AND NOT (T AND F) is true", () => {
            expect(evaluateCompositeCondition(group(group(F, or(T)), and(not(group(T, and(F))))), json)).toBe(true);
        });

        it("(F OR F2) AND T is false", () => {
            expect(evaluateCompositeCondition(group(group(F, or(F2)), and(T)), json)).toBe(false);
        });

        it("parentheses change the precedence: (T OR F) AND F is false", () => {
            expect(evaluateCompositeCondition(group(group(T, or(F)), and(F2)), json)).toBe(false);
        });

        it("F OR (T AND (F2 OR T2)) is true", () => {
            expect(evaluateCompositeCondition(group(F, or(group(T, and(group(F2, or(T2)))))), json)).toBe(true);
        });

        it("deeply nested negations", () => {
            // NOT (NOT (NOT (T))) -> false
            expect(evaluateCompositeCondition(not(group(not(group(not(group(T)))))), json)).toBe(false);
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

        it("items after a false item of the same AND run are skipped", () => {
            const { state, data } = spyJson();
            expect(evaluateCompositeCondition(group(F, and(readsSpy)), data)).toBe(false);
            expect(state.reads).toBe(0);
        });

        it("the items after a true AND run are skipped", () => {
            const { state, data } = spyJson();
            expect(evaluateCompositeCondition(group(T, and(T2), or(readsSpy), and(readsSpy)), data)).toBe(true);
            expect(state.reads).toBe(0);
        });

        it("the next run is evaluated when the previous one is false", () => {
            const { state, data } = spyJson();
            expect(evaluateCompositeCondition(group(F, and(readsSpy), or(readsSpy)), data)).toBe(true);
            expect(state.reads).toBe(1);
        });
    });

    describe("empty groups", () => {
        it("empty group is true", () => {
            expect(evaluateCompositeCondition(group(), json)).toBe(true);
        });

        it("negated empty group is false", () => {
            expect(evaluateCompositeCondition(not(group()), json)).toBe(false);
        });

        it("missing list behaves as an empty list", () => {
            const noList = { kind: "GROUP" } as unknown as CompositeConditionDataType;
            expect(evaluateCompositeCondition(noList, json)).toBe(true);
        });
    });

    describe("invalid input", () => {
        it("null or undefined node is false", () => {
            expect(evaluateCompositeCondition(null, json)).toBe(false);
            expect(evaluateCompositeCondition(undefined, json)).toBe(false);
        });

        it("null item inside a group is false", () => {
            const nullItem = null as unknown as CompositeConditionDataType;
            expect(evaluateCompositeCondition(group(F, nullItem), json)).toBe(false);
            expect(evaluateCompositeCondition(group(T, nullItem), json)).toBe(false);
        });

        it("unknown operator makes the group false, even when negated", () => {
            const xor = { ...T, operator: "XOR" } as unknown as CompositeConditionDataType;
            expect(evaluateCompositeCondition(group(T, xor), json)).toBe(false);
            expect(evaluateCompositeCondition(not(group(T, xor)), json)).toBe(false);
        });

        it("unknown operator on the first item is ignored", () => {
            const xor = { ...T, operator: "XOR" } as unknown as CompositeConditionDataType;
            expect(evaluateCompositeCondition(group(xor, and(T2)), json)).toBe(true);
        });

        it("unknown kind is false", () => {
            const other = { kind: "OTHER", a: c(1), type: "==", b: c(1) } as unknown as CompositeConditionDataType;
            expect(evaluateCompositeCondition(other, json)).toBe(false);
        });
    });
});
