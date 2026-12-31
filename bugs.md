# Bugs

## Un nodo que falló a medias se da por terminado, o no se puede cargar, si se editan sus funciones

- **Estado:** pendiente
- **Dónde:** `src/objects/flow/FlowCanvasExecution.ts`, métodos `execute()`, `getJson()` y `serializeModelAndState()`
- **Afecta a:** 1.10.0, y también a rpa-studio (la versión en Go), en `internal/flow/execution.go`

### Qué pasa

Un nodo con varias funciones falla en una de ellas y queda activo, a la espera del siguiente intento. Antes de ese intento, la app edita las funciones del nodo (`node.executions`).

Ejemplo: el nodo tiene las funciones `[A, B, C]`. `A` y `B` corren bien y `C` falla. Según lo que se edite:

| Edición | Al guardar y cargar | En el siguiente paso, sin cargar |
|---|---|---|
| Borrar `A` | Carga | **Se da por terminado y `C` nunca corre** |
| Borrar `B` y `C` | **Falla** con `Invalid status for node …` | Se da por terminado |
| Borrar todas | **Falla** con `Invalid status for node …` | Se da por terminado |
| Insertar otra antes de `A` | Carga | **`B` corre dos veces** y la nueva no corre |
| Borrar `C` | Carga | Se da por terminado (es correcto: ya corrió lo que queda) |
| Cambiar `C` | Carga | Corre `C` (es correcto) |

El primer caso es el más grave: no hay ningún error, y el flujo sigue por las flechas `onSuccess` aunque el nodo no haya completado su trabajo.

La carga falla igual con `loadJson(getJson())` y con `loadModelAndState(serializeModelAndState())`.

### Cómo reproducirlo

```ts
const v = (variable: string) => ({ type: "VAR", variable, constant: null });
const increment = (path: string) => ({
  name: "increment",
  inputs: [{ name: "in", source: v(path) }],
  outputs: [{ name: "out", source: v(path) }],
});
FlowCanvasExecution.RETRY_BASE_DELAY = 0;
const canvas = new FlowCanvasExecution();
await canvas.loadJson({
  id: "x",
  nodes: [
    {
      id: "n",
      type: "",
      isStart: true,
      // No hay ninguna función "missing", así que el nodo falla ahí
      executions: [increment("a"), increment("b"), { name: "missing", inputs: [], outputs: [] }],
    },
  ],
  arrows: [],
  model: { a: 0, b: 0 },
});
await canvas.execute(); // nextExecution queda en 2, la posición de "missing"

const { executions } = canvas.getNode("n")!;
executions.shift(); // borra la primera
await canvas.execute();
canvas.currentNodeIds[0].executed; // true, pero "missing" no volvió a correr
```

Para ver el error al cargar, cambiar `executions.shift()` por `executions.splice(1)`, y el segundo `execute()` por `await canvas.loadJson(canvas.getJson())`.

### Causa

El avance del nodo, `status.nextExecution`, es una **posición** en `node.executions`. Nada la actualiza cuando la lista cambia, así que después de editarla puede apuntar a otra función o más allá del final:

- `executeNode()` recorre desde `nextExecution` hasta el final. Si ya está en el final o más allá, no corre nada ni falla, y `runNode()` marca el nodo como terminado.
- `parseStatuses()` rechaza un `nextExecution` mayor que la cantidad de funciones. Esa validación es correcta: lo que está mal es guardar un estado así.

Las funciones también guardan su memoria por posición (`internal.fun7_0` es la de la función 0). Después de editar la lista, una función puede leer la memoria de otra.

### Corrección propuesta

Recordar qué funciones ya habían corrido cuando el nodo falló. Si las que están antes de `nextExecution` ya no son las mismas, el nodo **empieza de nuevo desde la primera función**, con un id nuevo para no heredar memoria.

No basta con comprobar que `nextExecution` no se pase del final: eso arregla la carga, pero no los casos de borrar `A` o insertar antes de `A`.

```ts
// The functions that a failed node already ran, as JSON
private ranBefore = new WeakMap<FlowNodeStatus, string>();

private ranFunctions({ nodeId, nextExecution }: FlowNodeStatus): string {
  const executions = this.getNode(nodeId)?.executions ?? [];
  return JSON.stringify(executions.slice(0, nextExecution));
}

// nextExecution is a position: if the functions before it were edited, it
// points to another one. The node then starts again, without memory.
private checkProgress() {
  for (const status of this.currentNodeIds) {
    const ran = this.ranBefore.get(status);
    const node = this.getNode(status.nodeId);
    if (node && ran !== undefined && ran != this.ranFunctions(status)) {
      status.nextExecution = 0;
      this.ranBefore.delete(status);
      this.currentIds.delete(node);
    }
  }
}
```

Dónde usarlo:

1. `runNode()`, cuando el intento falla: `this.ranBefore.set(status, this.ranFunctions(status))`.
2. `parseStatuses()`: lo mismo con cada estado cargado.
3. `execute()`: llamar a `checkProgress()` después de quitar los estados de los nodos eliminados.
4. `savedStatuses()`: llamar a `checkProgress()` antes de filtrar. Lo usan las dos formas de guardar.

Probado en una copia aparte de 1.10.0: corrige todos los casos de la tabla y pasan las 535 pruebas que había. En Go no está probado.

**Consecuencias:**

- Al empezar de nuevo, las funciones que ya habían corrido corren otra vez. Se prefiere a saltarse una función sin avisar.
- También empieza de nuevo si solo se cambia una entrada o una salida de una función que ya corrió, porque se compara todo su contenido.
- El nodo conserva `retryCounter`, así que editarlo no le da más intentos.
- Si el flujo se edita *después* de guardar solo la ejecución, `loadModelAndState()` puede seguir fallando con `Invalid status for node …`. Ahí no hay forma de saber qué había corrido.

### En rpa-studio

Es el mismo cambio, en `internal/flow/execution.go`:

- El JSON de las funciones que ya corrieron puede ser un campo de `activeNode`, que ya guarda los ids del nodo.
- Se llena en `runNode` y `parseStatuses`, y se comprueba en `step` y `savedStatuses`.
- El id nuevo se consigue con `delete(status.ids, node.Base())`.
- `json.Marshal` puede fallar si una constante no es un dato simple; hay que decidir qué hacer en ese caso.

Después, volver a correr `internal/flow/testdata/parity.mjs`. Sus flujos no editan funciones, así que `parity.json` no debería cambiar.

### Pruebas que harían falta

En `tests/objects/FlowCanvasExecution.test.ts` y en `internal/flow/execution_test.go`:

- Cada fila de la tabla, en el siguiente paso y después de guardar y cargar con las dos formas.
- Una función con memoria no lee la de otra después de borrar una anterior.
- Un nodo que falló y no se editó continúa desde la función que falló (ya hay pruebas).

## `execute()` falla si un listener elimina un nodo que iba a correr en ese paso

- **Estado:** corregido en 1.9.1
- **Dónde:** `src/objects/flow/FlowCanvasExecution.ts`, método `execute()`
- **Afecta a:** 1.9.0

### Qué pasa

Hay dos nodos listos para correr en el mismo paso, `a` y `b`. Un listener de `nodeStarted` llama a `removeNode("b")` cuando empieza `a`. Si `b` no tiene flechas, `execute()` rechaza con:

```
TypeError: Cannot read properties of undefined (reading 'id')
```

Consecuencias:

- **Con `start()`, el ciclo muere.** El rechazo ocurre dentro de un `setTimeout`, así que nadie puede capturarlo. Node termina el proceso, salvo que haya un manejador de `unhandledRejection`. Si lo hay, el estado queda en `PLAYING` pero no corre ningún paso más, y llamar otra vez a `start()` no hace nada. Para reanudarlo hay que llamar antes a `pause()` o `stop()`.
- **Con `execute()`, una función puede correr dos veces.** El paso se da por terminado aunque la función de `a` siga en curso. Si se llama a `execute()` de nuevo antes de que acabe, `a` vuelve a correr.
- **El paso queda a medias:** no se evalúan las flechas ni se emite `stepFinished`.

### Cómo reproducirlo

```ts
const canvas = new FlowCanvasExecution();
await canvas.loadJson({
  id: "x",
  nodes: [
    { id: "a", type: "", isStart: true },
    { id: "b", type: "", isStart: true },
  ],
  arrows: [],
});
canvas.subscribeEngine("nodeStarted", ({ nodeId }) => {
  if (nodeId == "a") void canvas.removeNode("b");
});
await canvas.execute(); // rechaza
```

### Causa

```ts
await Promise.all(
  pending.map((status) =>
    this.runNode(this.getNode(status.nodeId)!, status),
  ),
);
```

La lista `pending` se calcula antes de lanzar los nodos. `runNode(a)` emite `nodeStarted` de forma síncrona, de modo que el listener elimina `b` antes de que `map` llegue a él. Para `b`, `getNode()` ya devuelve `undefined`, el `!` lo oculta y `runNode` falla al leer `node.id`. Esa lectura está fuera de su `try`, así que `runNode` rechaza, aunque su comentario dice que nunca lo hace.

Si `b` tiene flechas no ocurre: `removeNode()` es asíncrono y las quita primero, así que `b` todavía está en el canvas cuando le toca arrancar.

### Corrección

`execute()` salta los nodos que ya no están en el canvas:

```ts
await Promise.all(
  pending.map((status) => {
    // Undefined if a listener removed it while the previous ones started
    const node = this.getNode(status.nodeId);
    return node && this.runNode(node, status);
  }),
);
```

### Pruebas

En `tests/objects/FlowCanvasExecution.test.ts`. Las dos fallan sin la corrección:

- `skips a node removed by a listener before it runs, and waits for the others`: con `execute()`, el paso espera a la función lenta del otro nodo, que corre una sola vez.
- `keeps running steps when a listener removes another node of the same step`: con `start()`, el ciclo sigue hasta terminar el flujo.
