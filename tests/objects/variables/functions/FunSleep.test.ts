import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { FlowCanvasExecution } from "../../../../src/objects/flow/FlowCanvasExecution.js";
import type { SimpleStateRunner } from "../../../../src/objects/flow/types.js";
import { resolveDynamicVariableAsync } from "../../../../src/objects/variables/dynamic-variable-tools.js";
import { FunSleep } from "../../../../src/objects/variables/functions/miscelaneous/FunSleep.js";
import type { DynamicVariableRef } from "../../../../src/objects/variables/types/DynamicVariables.js";

// Date.now() of the tests: it only moves when a test moves it. The timers never fire.
let now = 0;
beforeEach(() => {
    now = Date.UTC(2026, 0, 1);
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

// A canvas that has played for 50 millis
async function playing(): Promise<FlowCanvasExecution> {
    const canvas = new FlowCanvasExecution();
    await canvas.start({ millisSleepBetweenExecutions: 0 });
    now += 50;
    return canvas;
}

// The value of a sleep of the given millis, called with functionId
function sleep(millis: any, functionId: string, runner?: SimpleStateRunner): Promise<any> {
    const ref: DynamicVariableRef = {
        type: "FUN",
        variable: "",
        constant: null,
        func: {
            name: "sleep",
            inputs: [{ name: "in", source: { type: "CONS", variable: "", constant: millis } }],
            outputs: [],
        },
    };
    return resolveDynamicVariableAsync(ref, {}, () => new FunSleep(), runner, 7, functionId);
}

describe("FunSleep", () => {
    it("declares one required number input 'in' and one boolean output 'out'", () => {
        const spec = new FunSleep().getFunctionSpec();
        expect(spec.name).toBe("sleep");
        expect(spec.inputs.map((item) => [item.name, item.valueType, item.required])).toEqual([["in", "number", true]]);
        expect(spec.outputs.map((item) => [item.name, item.valueType])).toEqual([["out", "boolean"]]);
    });

    it("is registered on every canvas", () => {
        expect(new FlowCanvasExecution().getFunctionExecutor("sleep")).toBeInstanceOf(FunSleep);
    });

    it("is false until the millis pass since its first call, and true from then on", async () => {
        const canvas = await playing();
        expect(await sleep(1000, "7.a", canvas)).toBe(false);
        now += 999;
        expect(await sleep(1000, "7.a", canvas)).toBe(false);
        now += 1;
        expect(await sleep(1000, "7.a", canvas)).toBe(true);
        now += 5000;
        expect(await sleep(1000, "7.a", canvas)).toBe(true);
    });

    it("counts the time of each function id apart, in its context of the model", async () => {
        const canvas = await playing();
        await sleep(1000, "7.a", canvas);
        now += 1000;
        expect(await sleep(1000, "7.b", canvas)).toBe(false);
        expect(await sleep(1000, "7.a", canvas)).toBe(true);
        expect(canvas.model).toEqual({
            internal: { fun7_a: { startedAt: 50 }, fun7_b: { startedAt: 1050 } },
        });
    });

    it("only counts the time that the flow plays", async () => {
        // Its clock is at 0 until start()
        const stopped = new FlowCanvasExecution();
        expect(await sleep(1000, "7.a", stopped)).toBe(false);
        now += 5000;
        expect(await sleep(1000, "7.a", stopped)).toBe(false);

        const canvas = await playing();
        await sleep(1000, "7.a", canvas);
        await canvas.pause();
        now += 5000;
        expect(await sleep(1000, "7.a", canvas)).toBe(false);
        await canvas.start({ millisSleepBetweenExecutions: 0 });
        now += 1000;
        expect(await sleep(1000, "7.a", canvas)).toBe(true);
    });

    it("is true at once with 0 millis", async () => {
        expect(await sleep(0, "7.a", new FlowCanvasExecution())).toBe(true);
    });

    it.each([null, undefined])("fails when the millis are %s", async (millis) => {
        await expect(sleep(millis, "7.a", new FlowCanvasExecution())).rejects.toThrow(
            "sleep needs a value for its input in",
        );
    });

    it("is false without a flow, as there is no memory between calls", async () => {
        expect(await sleep(1000, "7.a")).toBe(false);
        now += 1000;
        expect(await sleep(1000, "7.a")).toBe(false);
    });
});
