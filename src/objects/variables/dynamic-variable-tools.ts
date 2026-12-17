
import type { ConditionDataType, DynamicVariableRef } from './types/DynamicVariables.js';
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

// Readable value for previews: JSON.stringify, or "undefined" when not found
export function stringifyValue(value: any): string {
    return value === undefined ? 'undefined' : JSON.stringify(value);
}
