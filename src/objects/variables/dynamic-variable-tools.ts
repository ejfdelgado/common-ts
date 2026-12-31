
import type {
    CompositeConditionDataType,
    ConditionDataType,
    DynamicVariableRef,
} from './types/DynamicVariables.js';
import type { FunctionLookup, FunctionType } from './functions/FunctionType.js';
import type { FlowModelAndState, SimpleStateRunner } from '../flow/types.js';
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

// What STOPPED_RUNNER has to save: a stopped flow without active nodes
const STOPPED_STATE: FlowModelAndState = {
    model: {},
    state: 'STOP',
    millisFromStart: 0,
    time: 0,
    currentNodeIds: [],
    errors: [],
    executionIds: [],
    lastExecutionId: 0,
};

// Runner of the functions evaluated without a flow, e.g. to preview a value in an editor:
// as a stopped flow, its clock is at 0 and there is nothing to control. The functions
// have no memory, so each call is the first one.
const STOPPED_RUNNER: SimpleStateRunner = {
    start: async () => {},
    pause: async () => {},
    stop: async () => {},
    getMillisFromStart: () => 0,
    subscribeRunner: () => () => {},
    readExecutionContextPath: () => undefined,
    writeExecutionContextPath: () => {},
    destroyExecutionContextPath: () => {},
    readFunctionContextPath: () => undefined,
    writeFunctionContextPath: () => {},
    destroyFunctionContextPath: () => {},
    serializeModelAndState: () => JSON.stringify(STOPPED_STATE),
    loadModelAndState: () => {},
};

// Like resolveDynamicVariable, and a FUN is run: its value is its first output. Nothing is
// written in json. Rejects if the function is not found or fails. runner is the flow that
// needs the value; without it the function sees a stopped one. executionId and functionId
// are the ids the function gets, see FunctionExecutor.internalExecute.
export async function resolveDynamicVariableAsync(
    ref: DynamicVariableRef | null | undefined,
    json: any,
    findFunction?: FunctionLookup,
    runner: SimpleStateRunner = STOPPED_RUNNER,
    executionId: number = 0,
    functionId: string = `${executionId}`,
): Promise<any> {
    if (ref?.type !== 'FUN') {
        return resolveDynamicVariable(ref, json);
    }
    const func = ref.func;
    const executor = func ? findFunction?.(func.name) : undefined;
    if (!func || !executor) {
        throw new Error(`No executor with name ${func?.name}`);
    }
    return executor.evaluate(func, json, runner, findFunction, executionId, functionId);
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
// found or fails, so a failure is never taken as a result. The function ids of its sides are
// conditionId followed by ".a" and ".b".
export async function evaluateConditionAsync(
    condition: ConditionDataType | null | undefined,
    json: any,
    findFunction?: FunctionLookup,
    runner?: SimpleStateRunner,
    executionId: number = 0,
    conditionId: string = `${executionId}`,
): Promise<boolean> {
    if (!condition) {
        return false;
    }
    const a = await resolveDynamicVariableAsync(
        condition.a, json, findFunction, runner, executionId, `${conditionId}.a`,
    );
    const b = await resolveDynamicVariableAsync(
        condition.b, json, findFunction, runner, executionId, `${conditionId}.b`,
    );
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
    const walk = walkCondition(node, '');
    let step = walk.next();
    while (!step.done) {
        step = walk.next(evaluateCondition(step.value.leaf, json));
    }
    return step.value;
}

// Like evaluateCompositeCondition, and runs the functions of the leaves, one after the
// other. The ones of a leaf that isn't needed for the result don't run, so in
// "a AND f() > 1" f only runs when a is true. Rejects if a function is not found or fails.
// executionId identifies this evaluation. Each function gets it, and an id of its own made
// of it and the place of the function in the tree, so it doesn't depend on which ones run.
export async function evaluateCompositeConditionAsync(
    node: CompositeConditionDataType | null | undefined,
    json: any,
    findFunction?: FunctionLookup,
    runner?: SimpleStateRunner,
    executionId: number = 0,
): Promise<boolean> {
    const walk = walkCondition(node, `${executionId}`);
    let step = walk.next();
    while (!step.done) {
        const { leaf, id } = step.value;
        step = walk.next(
            await evaluateConditionAsync(leaf, json, findFunction, runner, executionId, id),
        );
    }
    return step.value;
}

// The logic of a tree, without evaluating its leaves: yields each leaf needed for the
// result, takes its result back, and returns the result of the tree. The id of a leaf is
// the one of the root followed by its index in each group, e.g. "7.0.2".
type ConditionWalk = Generator<{ leaf: ConditionDataType; id: string }, boolean, boolean>;

function* walkCondition(node: CompositeConditionDataType | null | undefined, id: string): ConditionWalk {
    if (!node) {
        return false;
    }
    switch (node.kind) {
        case 'LEAF':
            return yield { leaf: node, id };
        case 'GROUP': {
            const list = node.list ?? [];
            if (list.some((item, i) => i > 0 && !isGroupOperator(item?.operator))) {
                return false;
            }
            const result = yield* walkGroupList(list, id);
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
function* walkGroupList(list: CompositeConditionDataType[], id: string): ConditionWalk {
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
            run = yield* walkCondition(item, `${id}.${i}`);
        }
    }
    return run;
}

// The ids that the functions of a tree get when evaluateCompositeConditionAsync evaluates
// it: of all of them, also of the ones that an evaluation doesn't need to run. id is the
// executionId, or the id of an inner item.
export function compositeConditionFunctionIds(
    node: CompositeConditionDataType | null | undefined,
    id: string,
): string[] {
    switch (node?.kind) {
        case 'LEAF':
            return [...valueFunctionIds(node.a, `${id}.a`), ...valueFunctionIds(node.b, `${id}.b`)];
        case 'GROUP':
            return (node.list ?? []).flatMap((item, i) => compositeConditionFunctionIds(item, `${id}.${i}`));
        default:
            return [];
    }
}

// The id of a function that runs with functionId, followed by the ones that
// FunctionExecutor gives to the functions in its inputs
export function functionIdsOf(func: FunctionType, functionId: string): string[] {
    const inputs = func.inputs ?? [];
    return [functionId, ...inputs.flatMap((input, i) => valueFunctionIds(input.source, `${functionId}.${i}`))];
}

function valueFunctionIds(ref: DynamicVariableRef | null | undefined, functionId: string): string[] {
    return ref?.type === 'FUN' && ref.func ? functionIdsOf(ref.func, functionId) : [];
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
