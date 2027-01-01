# Bugs

## Un nodo a medias se salta funciones, o no se puede cargar, si se editan sus funciones

- **Estado:** corregido en 1.10.2
- **Dónde:** `src/objects/flow/FlowCanvasExecution.ts`, métodos `executeNode()`, `getJson()` y `serializeModelAndState()`
- **Afecta a:** 1.10.1 y anteriores. También afectaba a rpa-studio (la versión en Go), donde tiene la misma corrección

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

La carga falla igual con `loadJson(getJson())` y con `loadModelAndState(serializeModelAndState())`. También falla si el nodo ya agotó sus intentos.

**También pasa si se edita mientras el nodo corre**, aunque nada haya fallado. Si se borra `A` mientras `A` corre, después corre `C`, y `B` se salta.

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

### Corrección

El motor recuerda una copia de las funciones que ya corrieron en cada nodo (`ranFunctions`). Si las que están antes de `nextExecution` ya no son las mismas, el nodo **empieza de nuevo desde la primera**, con otro id para no heredar memoria:

- `isOutdated()` compara las funciones por su contenido, y `restartIfOutdated()` hace que el nodo empiece de nuevo. Se llama antes de cada intento, y otra vez después de `nodeStarted`, porque un listener puede editar el nodo.
- `executeNode()` corre una copia de las funciones. Un intento sigue con las que tenía al empezar, aunque se editen mientras corre.
- `savedStatuses()` guarda desde la primera función los nodos que tienen que empezar de nuevo, y sus ids no se guardan. No cambia el estado, porque se puede guardar mientras el nodo corre.

No bastaba con comprobar que `nextExecution` no se pasara del final: eso arregla la carga, pero no los casos de borrar `A` o insertar antes de `A`.

**Consecuencias:**

- Al empezar de nuevo, las funciones que ya habían corrido corren otra vez. Se prefiere a saltarse una función sin avisar.
- También empieza de nuevo si solo se cambia una entrada o una salida de una función que ya corrió.
- El nodo conserva `retryCounter`, así que editarlo no le da más intentos.
- Lo que se edita mientras el nodo corre no se aplica en ese intento. Si el intento termina bien, se aplica la próxima vez que una flecha active el nodo.

**Lo que no resuelve:**

- La memoria de las funciones se guarda por posición. Si se reemplaza la función que falló, o se inserta otra justo antes, la nueva lee la memoria de la que falló. De las funciones incluidas solo `sleep` usa memoria, así que afecta sobre todo a funciones propias.
- Si el flujo se edita *después* de guardar solo la ejecución, `loadModelAndState()` puede seguir fallando con `Invalid status for node …`, o saltarse una función. Ahí no hay forma de saber qué había corrido.
- Si la app escribe ella misma un estado en `currentNodeIds`, el motor confía en su `nextExecution`.

### Pruebas

En `tests/objects/FlowCanvasExecution.test.ts`, el grupo `FlowCanvasExecution edited functions`. Cubre los casos de la tabla en el siguiente paso y después de guardar y cargar de las dos formas, y las ediciones mientras el nodo corre. Fallan sin la corrección, salvo las de los casos que ya eran correctos.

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
