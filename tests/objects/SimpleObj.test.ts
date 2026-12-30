import { describe, it, expect } from "vitest";

import { SimpleObj } from "../../src/objects/SimpleObj.js";
import { sortify } from "../../src/objects/Sortify.js";

describe("Get value", () => {
    const MY_CASES = [
        { name: "Read 1", obj: { a: 1 }, key: "a", val: 1 },
        { name: "Read 2", obj: { a: { b: 4 } }, key: "a.b", val: 4 },
        { name: "Read 3", obj: [6], key: "0", val: 6 },
        { name: "Read 4", obj: [{ x: 9 }], key: "0.x", val: 9 },
        { name: "Read 5", obj: null, key: "noex", val: null, def: null },
        { name: "Read 6", obj: { a: ["a", true, false] }, key: "a.2", val: false },
        { name: "Read 7", obj: { a: 1 }, key: "b", val: undefined },
        { name: "Read 8", obj: { x: { v: { a: null } } }, key: "x.v.a.n.j", val: "nada", def: "nada" },
    ];

    for (let i = 0; i < MY_CASES.length; i++) {
        const MY_CASE = MY_CASES[i]!;
        const obj = MY_CASE.obj;
        const key = MY_CASE.key;
        const def = MY_CASE.def;
        const myExpected = MY_CASE.val;
        const response = SimpleObj.getValue(obj, key, def);

        it(MY_CASE.name, () => {
            expect(response).toBe(myExpected);
        });
    }
});

describe("Set value", () => {
    const MY_CASES = [
        { name: "Write 1", obj: { a: 1 }, key: "a", val: 2, exp: { a: 2 } },
        { name: "Write 2", obj: { players: {} }, key: "players.P12", val: { name: "Edgar" }, exp: { players: { P12: { name: "Edgar" } } } },
    ];
    for (let i = 0; i < MY_CASES.length; i++) {
        const MY_CASE = MY_CASES[i]!;
        const obj = MY_CASE.obj;
        const key = MY_CASE.key;
        const val = MY_CASE.val;
        const myExpected = MY_CASE.exp;
        const response = SimpleObj.recreate(obj, key, val);
        const textoEsperado = sortify(myExpected);
        const textoCalculado = sortify(response);

        it(MY_CASE.name, () => {
            expect(textoCalculado).toBe(textoEsperado);
        });
    }
});

describe("The key decides the container", () => {
    const READ_CASES = [
        { name: "numeric key on an array", obj: { a: ["x"] }, key: "a.0", val: "x" },
        { name: "numeric key on an object", obj: { a: { 5: "x" } }, key: "a.5", val: "def" },
        { name: "numeric key on a root object", obj: { 5: "x" }, key: "5", val: "def" },
        { name: "non numeric key on an array", obj: { a: [1, 2] }, key: "a.length", val: "def" },
        { name: "key on a string", obj: { a: "text" }, key: "a.length", val: "def" },
        { name: "index out of the array", obj: { a: [1] }, key: "a.1", val: "def" },
        { name: "existing null", obj: { a: null }, key: "a", val: null },
        { name: "falsy values", obj: { a: [0, "", false] }, key: "a.0", val: 0 },
        { name: "inherited property", obj: {}, key: "constructor", val: "def" },
        { name: "empty path", obj: { a: 1 }, key: "", val: "def" },
    ];
    for (const { name, obj, key, val } of READ_CASES) {
        it(`Read ${name}`, () => {
            const before = JSON.stringify(obj);
            expect(SimpleObj.getValue(obj, key, "def")).toBe(val);
            expect(JSON.stringify(obj)).toBe(before);
        });
    }

    const WRITE_CASES: { name: string, obj: any, key: string, exp: any }[] = [
        { name: "creates an array", obj: {}, key: "a.0", exp: { a: ["x"] } },
        { name: "creates an object", obj: {}, key: "a.b", exp: { a: { b: "x" } } },
        { name: "creates nested arrays", obj: {}, key: "a.0.0", exp: { a: [["x"]] } },
        { name: "creates mixed containers", obj: {}, key: "a.0.b.0", exp: { a: [{ b: ["x"] }] } },
        { name: "keeps the other items", obj: { a: [1, 2] }, key: "a.1", exp: { a: [1, "x"] } },
        { name: "appends", obj: { a: [1, 2] }, key: "a.2", exp: { a: [1, 2, "x"] } },
        { name: "keeps the other keys", obj: { a: { b: 1, c: 2 } }, key: "a.b", exp: { a: { b: "x", c: 2 } } },
        { name: "writes in a root array", obj: [{ a: 1 }], key: "0.a", exp: [{ a: "x" }] },
        { name: "switches an empty {} to []", obj: { a: {} }, key: "a.0", exp: { a: ["x"] } },
        { name: "switches {} to [] losing data", obj: { a: { b: 1 } }, key: "a.0", exp: { a: ["x"] } },
        { name: "switches [] to {} losing data", obj: { a: [1, 2] }, key: "a.b", exp: { a: { b: "x" } } },
        { name: "switches {} to [] in the middle", obj: { a: { b: 1 } }, key: "a.0.c", exp: { a: [{ c: "x" }] } },
        { name: "switches [] to {} in the middle", obj: { a: [1, 2] }, key: "a.b.c", exp: { a: { b: { c: "x" } } } },
        { name: "switches {} to [] inside an array", obj: [{ a: 1 }, 2], key: "0.0", exp: [["x"], 2] },
        { name: "switches [] to {} inside an array", obj: [[1, 2], 2], key: "0.a", exp: [{ a: "x" }, 2] },
        { name: "replaces a primitive of an object", obj: { a: "text" }, key: "a.b", exp: { a: { b: "x" } } },
        { name: "replaces a primitive of an array", obj: { a: ["text"] }, key: "a.0.b", exp: { a: [{ b: "x" }] } },
        { name: "replaces null", obj: { a: null }, key: "a.0", exp: { a: ["x"] } },
        { name: "an own key named constructor", obj: {}, key: "constructor.prototype.a", exp: { constructor: { prototype: { a: "x" } } } },
    ];
    for (const { name, obj, key, exp } of WRITE_CASES) {
        it(`Write ${name}`, () => {
            const response = SimpleObj.recreate(obj, key, "x");
            // Modified in place
            expect(response).toBe(obj);
            // As JSON, a key written on an array would be lost
            expect(JSON.parse(JSON.stringify(response))).toEqual(exp);
            expect(SimpleObj.getValue(response, key)).toBe("x");
        });
    }

    it("Write switches the root {} to [] in the returned value", () => {
        const obj = { b: 1 };
        expect(SimpleObj.recreate(obj, "0", "x")).toEqual(["x"]);
        expect(obj).toEqual({ b: 1 });
    });

    it("Write switches the root [] to {} in the returned value", () => {
        const obj = [1, 2];
        expect(SimpleObj.recreate(obj, "a.b", "x")).toEqual({ a: { b: "x" } });
        expect(obj).toEqual([1, 2]);
    });

    it("Write nothing with an empty path", () => {
        const obj = { a: 1 };
        expect(SimpleObj.recreate(obj, "", "x")).toBe(obj);
        expect(obj).toEqual({ a: 1 });
    });

    it("Write throws if the root is not an object nor an array", () => {
        for (const root of [null, undefined, "text", 5]) {
            expect(() => SimpleObj.recreate(root, "a", "x")).toThrow(TypeError);
            expect(() => SimpleObj.recreate(root, "0", "x")).toThrow(TypeError);
        }
    });

    it("Write does not modify the prototype of the objects", () => {
        expect(() => SimpleObj.recreate({}, "__proto__.polluted", "x")).toThrow("__proto__");
        expect(() => SimpleObj.recreate({}, "a.__proto__.polluted", "x")).toThrow("__proto__");
        SimpleObj.recreate({}, "constructor.prototype.polluted", "x");
        expect(({} as any).polluted).toBeUndefined();
    });
});
