import { describe, it, expect } from "vitest";

import { evaluateCondition } from "../../../src/objects/variables/dynamic-variable-tools.js";
import type {
    ConditionDataType,
    ConditionType,
    DynamicVariableRef,
} from "../../../src/objects/variables/types/DynamicVariables.js";

// Reference to a value at a path inside the json
function v(variable: string): DynamicVariableRef {
    return { type: "VAR", variable, constant: null };
}

// Constant value
function c(constant: any): DynamicVariableRef {
    return { type: "CONS", variable: "", constant };
}

function cond(a: DynamicVariableRef, type: ConditionType, b: DynamicVariableRef, negated?: boolean): ConditionDataType {
    return negated === undefined ? { a, type, b } : { a, type, b, negated };
}

const json = {
    user: {
        age: 30,
        name: "Edgar Delgado",
        active: true,
        tags: ["admin", "dev", { level: 2 }],
        address: { city: "Bogota", zip: "110111" },
    },
};

interface Scenario {
    name: string;
    a: DynamicVariableRef;
    type: ConditionType;
    b: DynamicVariableRef;
    expected: boolean;
}

// One scenario that returns true and another that returns false
// for every supported data type and every condition it allows
const scenarios: Record<string, Scenario[]> = {
    number: [
        { name: "30 == 30", a: v("user.age"), type: "==", b: c(30), expected: true },
        { name: "30 == 31", a: v("user.age"), type: "==", b: c(31), expected: false },
        { name: "30 > 29", a: v("user.age"), type: ">", b: c(29), expected: true },
        { name: "30 > 30", a: v("user.age"), type: ">", b: c(30), expected: false },
        { name: "30 >= 30", a: v("user.age"), type: ">=", b: c(30), expected: true },
        { name: "30 >= 31", a: v("user.age"), type: ">=", b: c(31), expected: false },
        { name: "30 < 31", a: v("user.age"), type: "<", b: c(31), expected: true },
        { name: "30 < 30", a: v("user.age"), type: "<", b: c(30), expected: false },
        { name: "30 <= 30", a: v("user.age"), type: "<=", b: c(30), expected: true },
        { name: "30 <= 29", a: v("user.age"), type: "<=", b: c(29), expected: false },
    ],
    string: [
        { name: "EQUALS ignores case", a: v("user.name"), type: "==", b: c("edgar delgado"), expected: true },
        { name: "EQUALS different text", a: v("user.name"), type: "==", b: c("Edgar"), expected: false },
        { name: "STARTS_WITH prefix", a: v("user.name"), type: "STARTS_WITH", b: c("edg"), expected: true },
        { name: "STARTS_WITH suffix", a: v("user.name"), type: "STARTS_WITH", b: c("Delgado"), expected: false },
        { name: "ENDS_WITH suffix", a: v("user.name"), type: "ENDS_WITH", b: c("DELGADO"), expected: true },
        { name: "ENDS_WITH prefix", a: v("user.name"), type: "ENDS_WITH", b: c("Edgar"), expected: false },
        { name: "CONTAINS middle", a: v("user.name"), type: "CONTAINS", b: c("ar del"), expected: true },
        { name: "CONTAINS missing", a: v("user.name"), type: "CONTAINS", b: c("jose"), expected: false },
    ],
    boolean: [
        { name: "true == true", a: v("user.active"), type: "==", b: c(true), expected: true },
        { name: "true == false", a: v("user.active"), type: "==", b: c(false), expected: false },
    ],
    list: [
        {
            name: "EQUALS same elements in other order",
            a: v("user.tags"), type: "==", b: c([{ level: 2 }, "dev", "admin"]), expected: true,
        },
        {
            name: "EQUALS subset",
            a: v("user.tags"), type: "==", b: c(["admin", "dev"]), expected: false,
        },
        {
            name: "CONTAINS subset, objects compared by value",
            a: v("user.tags"), type: "CONTAINS", b: c(["dev", { level: 2 }]), expected: true,
        },
        {
            name: "CONTAINS element not in list",
            a: v("user.tags"), type: "CONTAINS", b: c(["guest"]), expected: false,
        },
    ],
    object: [
        {
            name: "EQUALS same keys in other order",
            a: v("user.address"), type: "==", b: c({ zip: "110111", city: "Bogota" }), expected: true,
        },
        {
            name: "EQUALS different value",
            a: v("user.address"), type: "==", b: c({ city: "Medellin", zip: "110111" }), expected: false,
        },
    ],
    undefined: [
        { name: "missing path == missing path", a: v("user.missing"), type: "==", b: v("other.missing"), expected: true },
        { name: "missing path == 30", a: v("user.missing"), type: "==", b: c(30), expected: false },
    ],
};

// b is converted to the data type of a before comparing
const conversions: Scenario[] = [
    // number: text is parsed with parseFloat
    { name: "number == numeric text", a: v("user.age"), type: "==", b: c("30"), expected: true },
    { name: "number > numeric text", a: v("user.age"), type: ">", b: c("29.5"), expected: true },
    { name: "number == non numeric text (NaN)", a: v("user.age"), type: "==", b: c("thirty"), expected: false },
    // boolean: "false", "0" and "" are false, any other text is true
    { name: "true == text 'TRUE'", a: v("user.active"), type: "==", b: c("TRUE"), expected: true },
    { name: "true == text 'yes'", a: v("user.active"), type: "==", b: c("yes"), expected: true },
    { name: "true == text 'false'", a: v("user.active"), type: "==", b: c("false"), expected: false },
    { name: "true == text ' False '", a: v("user.active"), type: "==", b: c(" False "), expected: false },
    { name: "true == text '0'", a: v("user.active"), type: "==", b: c("0"), expected: false },
    { name: "true == empty text", a: v("user.active"), type: "==", b: c(""), expected: false },
    { name: "true == number 1", a: v("user.active"), type: "==", b: c(1), expected: true },
    { name: "true == number 0", a: v("user.active"), type: "==", b: c(0), expected: false },
    { name: "false == text 'false'", a: c(false), type: "==", b: c("false"), expected: true },
    // string: b is turned into text
    { name: "numeric text == number", a: c("30"), type: "==", b: v("user.age"), expected: true },
    { name: "text CONTAINS number", a: v("user.address.zip"), type: "CONTAINS", b: c(111), expected: true },
    { name: "text == boolean", a: c("TRUE"), type: "==", b: c(true), expected: true },
    // list: a single value b is treated as a list of one element
    { name: "list CONTAINS single value", a: v("user.tags"), type: "CONTAINS", b: c("dev"), expected: true },
    { name: "list CONTAINS single missing value", a: v("user.tags"), type: "CONTAINS", b: c("guest"), expected: false },
    { name: "list of one == single value", a: c(["dev"]), type: "==", b: c("dev"), expected: true },
];

// Conditions the data type of a does not allow are always false
const unsupportedConditions: Scenario[] = [
    { name: "boolean >", a: v("user.active"), type: ">", b: c(false), expected: false },
    { name: "string >", a: v("user.name"), type: ">", b: c("A"), expected: false },
    { name: "number CONTAINS", a: v("user.age"), type: "CONTAINS", b: c(3), expected: false },
    { name: "list STARTS_WITH", a: v("user.tags"), type: "STARTS_WITH", b: c("admin"), expected: false },
    { name: "object CONTAINS", a: v("user.address"), type: "CONTAINS", b: c({ city: "Bogota" }), expected: false },
];

function runScenarios(list: Scenario[]): void {
    for (const s of list) {
        it(`${s.type}: ${s.name} -> ${s.expected}`, () => {
            expect(evaluateCondition(cond(s.a, s.type, s.b), json)).toBe(s.expected);
        });
    }
}

describe("evaluateCondition", () => {
    for (const [dataType, list] of Object.entries(scenarios)) {
        describe(`data type ${dataType}`, () => {
            runScenarios(list);
        });
    }

    describe("type conversion of b to the data type of a", () => {
        runScenarios(conversions);
    });

    describe("conditions not allowed for the data type", () => {
        runScenarios(unsupportedConditions);
    });

    describe("negated", () => {
        // Every scenario above, negated, returns the opposite result
        const all = [...Object.values(scenarios).flat(), ...conversions];
        for (const s of all) {
            it(`NOT ${s.type}: ${s.name} -> ${!s.expected}`, () => {
                expect(evaluateCondition(cond(s.a, s.type, s.b, true), json)).toBe(!s.expected);
            });
        }

        it("negated false behaves as not negated", () => {
            expect(evaluateCondition(cond(v("user.age"), ">", c(18), false), json)).toBe(true);
            expect(evaluateCondition(cond(v("user.age"), "<", c(18), false), json)).toBe(false);
        });
    });

    describe("invalid input", () => {
        it("null or undefined condition is false", () => {
            expect(evaluateCondition(null, json)).toBe(false);
            expect(evaluateCondition(undefined, json)).toBe(false);
        });

        it("unsupported data type of a (function) is false", () => {
            expect(evaluateCondition(cond(c(() => 1), "==", c(1)), json)).toBe(false);
        });

        it("json without the path resolves to undefined", () => {
            expect(evaluateCondition(cond(v("user.age"), "==", c(30)), null)).toBe(false);
            expect(evaluateCondition(cond(v("user.age.value"), "==", c(30)), json)).toBe(false);
        });
    });
});
