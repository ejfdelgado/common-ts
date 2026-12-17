import { BoolComparable } from "./bool.js";
import type { ComparableData } from "./comparable.js";
import { ListComparable } from "./list.js";
import { NumericComparable } from "./numeric.js";
import { ObjComparable } from "./obj.js";
import { TextComparable } from "./text.js";

// Exrtract to library
export class ComparableFamily {
    static getComparable(a: any): ComparableData {
        const type = typeof a;
        switch (type) {
            case "number":
                return NumericComparable;
            case "string":
                return TextComparable;
            case "boolean":
                return BoolComparable;
            case "undefined":
                // Unresolved values (e.g. a path not found) only support equality
                return ObjComparable;
            case "object":
                if (a instanceof Array) {
                    return ListComparable;
                } else {
                    return ObjComparable;
                }
            default:
                throw new Error(`Unsupported data type ${type}`);
        }
    }
}