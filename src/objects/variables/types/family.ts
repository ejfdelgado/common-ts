import { BoolComparable } from "./bool";
import { ComparableData } from "./comparable";
import { ListComparable } from "./list";
import { NumericComparable } from "./numeric";
import { ObjComparable } from "./obj";
import { TextComparable } from "./text";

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