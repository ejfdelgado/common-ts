
import type {
    CompositeConditionDataType,
    ConditionDataType,
    DynamicVariableRef,
} from './types/DynamicVariables.js';
import type { FunctionLookup } from './functions/FunctionType.js';
import type { SimpleStateRunner } from '../flow/types.js';
import { ComparableFamily } from './types/family.js';

// Exrtract to library
// Value at a dot separated path inside json, undefined if the path does not exist
export function resolveJsonPath(json: any, path: string | null | undefined): any {
    if (!path) {
        return undefined;
    }
    let current: any = json;
    for (const key of path.split('.')) {
        if (current === null || typeof current !== 'object' || !(key in current)) {
            return undefined;
        }
        current = current[key];
    }
    return current;
}

// Value of a DynamicVariableRef: its constant or the value at its path inside json.
// Functions are asynchronous, so a FUN is undefined here: use resolveDynamicVariableAsync.
export function resolveDynamicVariable(ref: DynamicVariableRef | null | undefined, json: any): any {
    if (!ref) {
        return undefined;
    }
    if (ref.type === 'VAR') {
        return resolveJsonPath(json, ref.variable);
    }
    if (ref.type === 'FUN') {
        return undefined;
    }
    return ref.constant;
}

// Runner of the functions evaluated without a flow, e.g. to preview a value in an editor:
// as a stopped flow, its clock is at 0 and there is nothing to control
const STOPPED_RUNNER: SimpleStateRunner = {
    start: async () => {},
    pause: async () => {},
    stop: async () => {},
    getMillisFromStart: () => 0,
    subscribeRunner: () => () => {},
};

// Like resolveDynamicVariable, and a FUN is run: its value is its first output. Nothing is
// written in json. Rejects if the function is not found or fails. runner is the flow that
// needs the value; without it the function sees a stopped one.
export async function resolveDynamicVariableAsync(
    ref: DynamicVariableRef | null | undefined,
    json: any,
    findFunction?: FunctionLookup,
    runner: SimpleStateRunner = STOPPED_RUNNER,
): Promise<any> {
    if (ref?.type !== 'FUN') {
        return resolveDynamicVariable(ref, json);
    }
    const func = ref.func;
    const executor = func ? findFunction?.(func.name) : undefined;
    if (!func || !executor) {
        throw new Error(`No executor with name ${func?.name}`);
    }
    return executor.evaluate(func, json, runner, findFunction);
}

// Evaluates "a <type> b" against json, using the comparable of a's data type.
// The result is negated when condition.negated is true.
// A condition with a FUN is false, even negated: use evaluateConditionAsync.
export function evaluateCondition(condition: ConditionDataType | null | undefined, json: any): boolean {
    if (!condition) {
        return false;
    }
    if (condition.a?.type === 'FUN' || condition.b?.type === 'FUN') {
        return false;
    }
    const a = resolveDynamicVariable(condition.a, json);
    const b = resolveDynamicVariable(condition.b, json);
    return compareValues(a, condition, b);
}

// Like evaluateCondition, and runs the functions of the condition. Rejects if one is not
// found or fails, so a failure is never taken as a result.
export async function evaluateConditionAsync(
    condition: ConditionDataType | null | undefined,
    json: any,
    findFunction?: FunctionLookup,
    runner?: SimpleStateRunner,
): Promise<boolean> {
    if (!condition) {
        return false;
    }
    const a = await resolveDynamicVariableAsync(condition.a, json, findFunction, runner);
    const b = await resolveDynamicVariableAsync(condition.b, json, findFunction, runner);
    return compareValues(a, condition, b);
}

function compareValues(a: any, condition: ConditionDataType, b: any): boolean {
    let result = false;
    try {
        result = ComparableFamily.getComparable(a).compare(a, condition.type, b);
    } catch (err) {
        // Unsupported data type (function, symbol, bigint)
        result = false;
    }
    return condition.negated ? !result : result;
}

// Evaluates a tree of conditions against json.
// A leaf is evaluated with evaluateCondition. A group joins the results of its list
// with the operator of each item (AND before OR), evaluating only the items needed
// for the result, and is negated when group.negated is true.
// An empty group is true. A missing operator means AND.
// A missing node, an unknown kind or a group with an unknown operator is false.
// A leaf with a FUN is false: use evaluateCompositeConditionAsync.
export function evaluateCompositeCondition(node: CompositeConditionDataType | null | undefined, json: any): boolean {
    const walk = walkCondition(node);
    let step = walk.next();
    while (!step.done) {
        step = walk.next(evaluateCondition(step.value, json));
    }
    return step.value;
}

// Like evaluateCompositeCondition, and runs the functions of the leaves, one after the
// other. The ones of a leaf that isn't needed for the result don't run, so in
// "a AND f() > 1" f only runs when a is true. Rejects if a function is not found or fails.
export async function evaluateCompositeConditionAsync(
    node: CompositeConditionDataType | null | undefined,
    json: any,
    findFunction?: FunctionLookup,
    runner?: SimpleStateRunner,
): Promise<boolean> {
    const walk = walkCondition(node);
    let step = walk.next();
    while (!step.done) {
        step = walk.next(await evaluateConditionAsync(step.value, json, findFunction, runner));
    }
    return step.value;
}

// The logic of a tree, without evaluating its leaves: yields each leaf needed for the
// result, takes its result back, and returns the result of the tree
type ConditionWalk = Generator<ConditionDataType, boolean, boolean>;

function* walkCondition(node: CompositeConditionDataType | null | undefined): ConditionWalk {
    if (!node) {
        return false;
    }
    switch (node.kind) {
        case 'LEAF':
            return yield node;
        case 'GROUP': {
            const list = node.list ?? [];
            if (list.some((item, i) => i > 0 && !isGroupOperator(item?.operator))) {
                return false;
            }
            const result = yield* walkGroupList(list);
            return node.negated ? !result : result;
        }
        default:
            return false;
    }
}

function isGroupOperator(operator: unknown): boolean {
    return operator === undefined || operator === null || operator === 'AND' || operator === 'OR';
}

// "a AND b OR c AND d" as "(a AND b) OR (c AND d)": the list is split by OR into runs of
// items joined by AND. Items of a run already false are skipped, and the first true run
// returns true without evaluating the rest.
function* walkGroupList(list: CompositeConditionDataType[]): ConditionWalk {
    // Result of the current run of items joined by AND
    let run = true;
    for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (i > 0 && item?.operator === 'OR') {
            if (run) {
                return true;
            }
            run = true;
        }
        if (run) {
            run = yield* walkCondition(item);
        }
    }
    return run;
}

// Readable value for previews: JSON.stringify, or "undefined" when not found
export function stringifyValue(value: any): string {
    return value === undefined ? 'undefined' : JSON.stringify(value);
}

// Readable text of a DynamicVariableRef: its variable path, its constant as JSON, or its
// function with its inputs, e.g. increment(user.age).
// "?" when the variable path or the function is still empty.
export function dynamicVariableToText(ref: DynamicVariableRef | null | undefined): string {
    if (!ref) {
        return '?';
    }
    if (ref.type === 'VAR') {
        return ref.variable || '?';
    }
    if (ref.type === 'FUN') {
        if (!ref.func?.name) {
            return '?';
        }
        const inputs = (ref.func.inputs ?? []).map((input) => dynamicVariableToText(input.source));
        return `${ref.func.name}(${inputs.join(', ')})`;
    }
    return stringifyValue(ref.constant);
}

// Readable text of a condition, e.g. user.age >= 18 or NOT (user.name STARTS_WITH "Ed")
export function conditionToText(condition: ConditionDataType | null | undefined): string {
    if (!condition) {
        return '';
    }
    const text = `${dynamicVariableToText(condition.a)} ${condition.type} ${dynamicVariableToText(condition.b)}`;
    return condition.negated ? `NOT (${text})` : text;
}

// Readable text of a tree of conditions, e.g. a > 1 AND (b == 2 OR NOT (c == 3)).
// Inner groups are wrapped in parentheses, the root group only when negated.
// When a group mixes AND and OR, its AND runs are wrapped too to show the precedence:
// (a AND b) OR c.
export function compositeConditionToText(node: CompositeConditionDataType | null | undefined): string {
    return compositeConditionText(node, true);
}

function compositeConditionText(node: CompositeConditionDataType | null | undefined, root: boolean): string {
    if (!node) {
        return '';
    }
    switch (node.kind) {
        case 'LEAF':
            return conditionToText(node);
        case 'GROUP': {
            // Texts of the items, split by OR into runs joined by AND
            const runs: string[][] = [];
            (node.list ?? []).forEach((item) => {
                const text = compositeConditionText(item, false);
                const last = runs[runs.length - 1];
                if (!last || item?.operator === 'OR') {
                    runs.push([text]);
                } else {
                    last.push(text);
                }
            });
            const mixed = runs.length > 1;
            const inner = runs
                .map((run) => mixed && run.length > 1 ? `(${run.join(' AND ')})` : run.join(' AND '))
                .join(' OR ');
            if (node.negated) {
                return `NOT (${inner})`;
            }
            return root ? inner : `(${inner})`;
        }
        default:
            return '';
    }
}
