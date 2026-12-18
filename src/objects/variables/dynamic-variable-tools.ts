
import type {
    CompositeConditionDataType,
    ConditionDataType,
    DynamicVariableRef,
} from './types/DynamicVariables.js';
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

// Value of a DynamicVariableRef: its constant or the value at its path inside json
export function resolveDynamicVariable(ref: DynamicVariableRef | null | undefined, json: any): any {
    if (!ref) {
        return undefined;
    }
    if (ref.type === 'VAR') {
        return resolveJsonPath(json, ref.variable);
    }
    return ref.constant;
}

// Evaluates "a <type> b" against json, using the comparable of a's data type.
// The result is negated when condition.negated is true.
export function evaluateCondition(condition: ConditionDataType | null | undefined, json: any): boolean {
    if (!condition) {
        return false;
    }
    const a = resolveDynamicVariable(condition.a, json);
    const b = resolveDynamicVariable(condition.b, json);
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
export function evaluateCompositeCondition(node: CompositeConditionDataType | null | undefined, json: any): boolean {
    if (!node) {
        return false;
    }
    switch (node.kind) {
        case 'LEAF':
            return evaluateCondition(node, json);
        case 'GROUP': {
            const list = node.list ?? [];
            if (list.some((item, i) => i > 0 && !isGroupOperator(item?.operator))) {
                return false;
            }
            const result = evaluateGroupList(list, json);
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
function evaluateGroupList(list: CompositeConditionDataType[], json: any): boolean {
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
            run = evaluateCompositeCondition(item, json);
        }
    }
    return run;
}

// Readable value for previews: JSON.stringify, or "undefined" when not found
export function stringifyValue(value: any): string {
    return value === undefined ? 'undefined' : JSON.stringify(value);
}

// Readable text of a DynamicVariableRef: its variable path, or its constant as JSON.
// "?" when the variable path is still empty.
export function dynamicVariableToText(ref: DynamicVariableRef | null | undefined): string {
    if (!ref) {
        return '?';
    }
    if (ref.type === 'VAR') {
        return ref.variable || '?';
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
