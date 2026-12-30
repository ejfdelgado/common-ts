# common-ts

## SimpleObj

Reads and writes a generic JSON using paths of keys separated by dots.

```ts
import { SimpleObj } from "ejfdelgado-common-ts";

const model = { people: [{ name: "Ana" }] };

SimpleObj.getValue(model, "people.0.name");            // "Ana"
SimpleObj.getValue(model, "people.7.name", "Nobody");  // "Nobody"
SimpleObj.recreate(model, "people.1.name", "Luis");    // creates people[1]
```

### The key decides the container

| Key | Container | Example |
|---|---|---|
| Numeric (only digits) | always an array `[]` | `people.0` |
| Any other | always an object `{}` | `people.ana` |

This holds for reads and writes:

- An object is never accessed with a numeric key, even if it has one. In
  `{ a: { 5: "x" } }` the path `a.5` does not exist.
- An array is only accessed with numeric keys, so `a.length` does not exist
  either.
- Ids and timestamps made only of digits can't be keys of an object. Use a
  prefix: `people.u42`, not `people.42`.
- The same applies to what uses `SimpleObj`. In a model synced with `MyTuples`,
  adding the key `42` to the object `people` turns `people` into an array on the
  receiver, and its other keys are lost. A `for` of `MyTemplate` can't read the
  items of an object with numeric keys.

### Switching between `[]` and `{}`

Writing with the other kind of key switches the container. **Its previous
content is lost**:

```ts
SimpleObj.recreate({ a: [1, 2] }, "a.name", "x");  // { a: { name: "x" } }
SimpleObj.recreate({ a: { b: 1 } }, "a.0", "x");   // { a: ["x"] }
```

Reading never switches anything.

The object is modified in place, except when the first key switches the root
itself. A variable can't be turned from `{}` into `[]` by the function, so the
original is left as it was and the new root is returned:

```ts
let model: any = { b: 1 };
model = SimpleObj.recreate(model, "0", "x");       // ["x"]
```

### Other rules

- `getValue` returns the default value when the path does not exist or its value
  is `undefined`. An existing `null` is returned as `null`.
- Only own properties are read: `getValue({}, "constructor", "def")` is `"def"`.
- `recreate` throws if the root is not an object nor an array, or if the path has
  the key `__proto__`.
- A key that contains a dot can't be addressed.
