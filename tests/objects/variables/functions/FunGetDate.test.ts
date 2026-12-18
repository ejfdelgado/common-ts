import { describe, it, expect, vi, afterEach } from "vitest";

import type { FunctionType } from "../../../../src/objects/variables/functions/FunctionType.js";
import { FunGetDate } from "../../../../src/objects/variables/functions/miscelaneous/FunGetDate.js";
import type { DynamicVariableRef } from "../../../../src/objects/variables/types/DynamicVariables.js";

// Reference to a value at a path inside the model
function v(variable: string): DynamicVariableRef {
    return { type: "VAR", variable, constant: null };
}

// The spec of FunGetDate with its "out" connector wired to the given source
function wired(output: DynamicVariableRef): FunctionType {
    const spec = new FunGetDate().getFunctionSpec();
    spec.outputs[0]!.source = output;
    return spec;
}

const NOW = Date.UTC(2026, 11, 18, 14, 30, 0);

describe("FunGetDate", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("declares no inputs and one output 'out'", () => {
        const spec = new FunGetDate().getFunctionSpec();
        expect(spec.name).toBe("getDate");
        expect(spec.inputs).toEqual([]);
        expect(spec.outputs.map((item) => item.name)).toEqual(["out"]);
    });

    it("returns the current time in epoch millis as 'out'", async () => {
        vi.spyOn(Date, "now").mockReturnValue(NOW);
        await expect(new FunGetDate().internalExecute({})).resolves.toEqual({ out: NOW });
    });

    it("returns a real current time when Date.now is not mocked", async () => {
        const before = Date.now();
        const { out } = await new FunGetDate().internalExecute({});
        const after = Date.now();
        expect(typeof out).toBe("number");
        expect(out).toBeGreaterThanOrEqual(before);
        expect(out).toBeLessThanOrEqual(after);
    });

    it("writes the current time into a variable of the model", async () => {
        vi.spyOn(Date, "now").mockReturnValue(NOW);
        const model: any = { other: true };
        await new FunGetDate().execute(wired(v("event.createdAt")), model);
        expect(model).toEqual({ other: true, event: { createdAt: NOW } });
    });

    it("leaves the model unchanged when the output is the spec's CONS default", async () => {
        const model: any = { a: 1 };
        await new FunGetDate().execute(new FunGetDate().getFunctionSpec(), model);
        expect(model).toEqual({ a: 1 });
    });
});
