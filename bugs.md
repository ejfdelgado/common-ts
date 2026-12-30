# Bugs

## `execute()` falla si un listener elimina un nodo que iba a correr en ese paso

- **Estado:** corregido, sin publicar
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
