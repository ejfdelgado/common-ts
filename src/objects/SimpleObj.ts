
// A key made only of digits is numeric
const isNumericKey = (key: string): boolean => /^\d+$/.test(key);

// true when container is the one the key requires: an array for a numeric key,
// an object that is not an array for any other key
const accepts = (container: any, key: string): boolean => {
    if (typeof container !== "object" || container === null) return false;
    return Array.isArray(container) === isNumericKey(key);
};

const emptyFor = (key: string): any => (isNumericKey(key) ? [] : {});

// Only own properties count, so "constructor" is not found in {}
const readChild = (container: any, key: string): any => {
    const name = isNumericKey(key) ? Number(key) : key;
    return Object.prototype.hasOwnProperty.call(container, name) ? container[name] : undefined;
};

const writeChild = (container: any, key: string, value: any): void => {
    container[isNumericKey(key) ? Number(key) : key] = value;
};

/**
 * Reads and writes a generic JSON using paths of keys separated by dots, like
 * "people.0.name".
 *
 * Design decision: the key decides the container.
 *
 * - A numeric key (only digits) always addresses an array: []
 * - Any other key always addresses an object: {}
 *
 * So an object is never read nor written with a numeric key, even if it has
 * one: in { a: { 5: "x" } } the path "a.5" does not exist. Ids and timestamps
 * made only of digits are not valid keys of an object, use a prefix: "u5".
 */
export class SimpleObj {
    /**
     * Writes value at path and returns the root.
     *
     * Each container of the path that is missing, or is not the one its next
     * key requires, is replaced by an empty one. This is how to switch between
     * [] and {}, and THE PREVIOUS CONTENT IS LOST:
     *
     *     recreate({ a: [1, 2] }, "a.name", "x")  // { a: { name: "x" } }
     *     recreate({ a: { b: 1 } }, "a.0", "x")   // { a: ["x"] }
     *
     * obj is modified in place, except when the first key switches the root:
     * then obj is left as it was and the new root is returned, so use the
     * returned value:
     *
     *     model = recreate(model, "0", "x")       // ["x"]
     *
     * Throws if obj is not an object nor an array, or if path has the key
     * "__proto__". An empty path writes nothing.
     */
    static recreate(obj: any, path: string, value: any): any {
        if (typeof path !== "string" || !path.length) return obj;
        if (typeof obj !== "object" || obj === null) {
            throw new TypeError(`Can't write "${path}": the root is not an object nor an array`);
        }

        const keys = path.split(".");
        // It would modify the prototype of every object
        if (keys.includes("__proto__")) {
            throw new Error(`Can't write "${path}": __proto__ is not a valid key`);
        }

        const root = accepts(obj, keys[0]!) ? obj : emptyFor(keys[0]!);
        let current = root;
        for (let i = 0; i < keys.length - 1; i++) {
            const key = keys[i]!;
            const nextKey = keys[i + 1]!;
            let child = readChild(current, key);
            if (!accepts(child, nextKey)) {
                child = emptyFor(nextKey);
                writeChild(current, key, child);
            }
            current = child;
        }
        writeChild(current, keys[keys.length - 1]!, value);
        return root;
    }

    /**
     * Reads the value at path. Never modifies obj.
     *
     * Returns defaultValue if the path does not exist, if its value is
     * undefined, or if a key does not match its container (a numeric key on an
     * object, or any other key on an array, "length" included). An existing
     * null is returned as null, not as defaultValue.
     */
    static getValue(obj: any, path: string, defaultValue: any = undefined): any {
        if (typeof path !== "string" || !path.length) return defaultValue;

        let current: any = obj;
        for (const key of path.split(".")) {
            if (!accepts(current, key)) return defaultValue;
            current = readChild(current, key);
        }
        return current === undefined ? defaultValue : current;
    }
}
