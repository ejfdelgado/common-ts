import { describe, it, expect } from "vitest";

import {
    compositeConditionToText,
    conditionToText,
    dynamicVariableToText,
} from "../../../src/objects/variables/dynamic-variable-tools.js";
import type {
    CompositeConditionDataType,
    ConditionType,
    DynamicVariableRef,
    GroupConditionDataType,
    LeafConditionDataType,
} from "../../../src/objects/variables/types/DynamicVariables.js";

function v(variable: string): DynamicVariableRef {
    return { type: "VAR", variable, constant: null };
}

function c(constant: any): DynamicVariableRef {
    return { type: "CONS", variable: "", constant };
}

function leaf(a: DynamicVariableRef, type: ConditionType, b: DynamicVariableRef, negated?: boolean): LeafConditionDataType {
    return { kind: "LEAF", a, type, b, negated };
}

function group(...list: CompositeConditionDataType[]): GroupConditionDataType {
    return { kind: "GROUP", list };
}

function not(g: GroupConditionDataType): GroupConditionDataType {
    return { ...g, negated: true };
}

function and<T extends CompositeConditionDataType>(item: T): T {
    return { ...item, operator: "AND" };
}

function or<T extends CompositeConditionDataType>(item: T): T {
    return { ...item, operator: "OR" };
}

const A = leaf(v("user.age"), ">=", c(18));
const B = leaf(v("user.name"), "STARTS_WITH", c("Ed"));
const C = leaf(v("user.active"), "==", c(true));
const D = leaf(v("user.tags"), "CONTAINS", c(["admin"]));

describe("dynamicVariableToText", () => {
    it("variable shows its path", () => {
        expect(dynamicVariableToText(v("user.age"))).toBe("user.age");
    });

    it("constant shows its JSON", () => {
        expect(dynamicVariableToText(c(18))).toBe("18");
        expect(dynamicVariableToText(c("Ed"))).toBe('"Ed"');
        expect(dynamicVariableToText(c({ x: [1] }))).toBe('{"x":[1]}');
        expect(dynamicVariableToText(c(undefined))).toBe("undefined");
    });

    it("empty path or missing ref shows ?", () => {
        expect(dynamicVariableToText(v(""))).toBe("?");
        expect(dynamicVariableToText(null)).toBe("?");
    });
});

describe("conditionToText", () => {
    it("a type b", () => {
        expect(conditionToText(A)).toBe("user.age >= 18");
    });

    it("negated", () => {
        expect(conditionToText(leaf(v("user.age"), ">=", c(18), true))).toBe("NOT (user.age >= 18)");
    });

    it("missing condition is empty", () => {
        expect(conditionToText(null)).toBe("");
    });
});

describe("compositeConditionToText", () => {
    it("single leaf", () => {
        expect(compositeConditionToText(A)).toBe("user.age >= 18");
    });

    it("root group without parentheses", () => {
        expect(compositeConditionToText(group(A, and(B)))).toBe('user.age >= 18 AND user.name STARTS_WITH "Ed"');
    });

    it("missing operator shows AND", () => {
        expect(compositeConditionToText(group(A, B))).toBe('user.age >= 18 AND user.name STARTS_WITH "Ed"');
    });

    it("negated root group in parentheses", () => {
        expect(compositeConditionToText(not(group(A, or(B))))).toBe('NOT (user.age >= 18 OR user.name STARTS_WITH "Ed")');
    });

    it("inner groups in parentheses", () => {
        expect(compositeConditionToText(group(A, and(group(B, or(C))))))
            .toBe('user.age >= 18 AND (user.name STARTS_WITH "Ed" OR user.active == true)');
    });

    it("negated inner group", () => {
        expect(compositeConditionToText(group(A, and(not(group(B, or(C)))))))
            .toBe('user.age >= 18 AND NOT (user.name STARTS_WITH "Ed" OR user.active == true)');
    });

    it("mixed AND and OR show the precedence", () => {
        expect(compositeConditionToText(group(A, and(B), or(C), and(D))))
            .toBe('(user.age >= 18 AND user.name STARTS_WITH "Ed") OR (user.active == true AND user.tags CONTAINS ["admin"])');
        expect(compositeConditionToText(group(A, or(B), and(C))))
            .toBe('user.age >= 18 OR (user.name STARTS_WITH "Ed" AND user.active == true)');
    });

    it("only OR needs no extra parentheses", () => {
        expect(compositeConditionToText(group(A, or(B), or(C)))).toBe('user.age >= 18 OR user.name STARTS_WITH "Ed" OR user.active == true');
    });

    it("operator of the first item is ignored", () => {
        expect(compositeConditionToText(group(or(A), and(B)))).toBe('user.age >= 18 AND user.name STARTS_WITH "Ed"');
    });

    it("empty groups", () => {
        expect(compositeConditionToText(group())).toBe("");
        expect(compositeConditionToText(group(A, and(group())))).toBe("user.age >= 18 AND ()");
    });

    it("missing node is empty", () => {
        expect(compositeConditionToText(null)).toBe("");
        expect(compositeConditionToText(undefined)).toBe("");
    });
});
