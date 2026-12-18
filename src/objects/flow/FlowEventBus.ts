// Receives the data of an event and its name. What it returns is ignored, so
// e.g. (data) => list.push(data) is fine. It may be async: it is not awaited,
// and a rejection is only logged.
export type FlowEventListener<D = any, N extends string = string> = (
  data: D,
  name: N,
) => unknown;

// One topic of events: its listeners by event name. Events maps each event
// name to the type of its data.
//
// Listeners are called in the order they subscribed, each with its own copy
// of the data, which must be plain data. A listener that throws or rejects is
// logged and doesn't stop the others or reach the code that emitted.
export class FlowEventBus<Events extends object> {
  private listeners = new Map<string, Set<FlowEventListener<any, any>>>();
  // Names the topic in the log of a failed listener, e.g. "engine" logs
  // "Listener of engine event nodeStarted failed"
  private label: string;

  constructor(label = "") {
    this.label = label;
  }

  // Calls listener each time name is emitted. Returns a function that
  // unsubscribes it. Subscribing the same listener twice to the same name has
  // no effect.
  subscribe<K extends keyof Events & string>(
    name: K,
    listener: FlowEventListener<Events[K], K>,
  ): () => void {
    let set = this.listeners.get(name);
    if (!set) {
      set = new Set();
      this.listeners.set(name, set);
    }
    set.add(listener);
    return () => {
      this.unsubscribe(name, listener);
    };
  }

  // Returns false if the listener was not subscribed to name
  unsubscribe<K extends keyof Events & string>(
    name: K,
    listener: FlowEventListener<Events[K], K>,
  ): boolean {
    const set = this.listeners.get(name);
    if (!set || !set.delete(listener)) {
      return false;
    }
    if (set.size == 0) {
      this.listeners.delete(name);
    }
    return true;
  }

  emit<K extends keyof Events & string>(name: K, data: Events[K]): void {
    const set = this.listeners.get(name);
    if (!set) {
      return;
    }
    // A copy, so listeners that subscribe or unsubscribe while being notified
    // don't change who gets this event
    for (const listener of [...set]) {
      try {
        const result = listener(structuredClone(data), name);
        if (result instanceof Promise) {
          result.catch((error) => this.logListenerError(name, error));
        }
      } catch (error) {
        this.logListenerError(name, error);
      }
    }
  }

  private logListenerError(name: string, error: unknown) {
    const topic = this.label ? `${this.label} event` : "event";
    console.error(`Listener of ${topic} ${name} failed`, error);
  }
}
