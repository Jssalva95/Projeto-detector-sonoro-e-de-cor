import { ApiError } from "../api/errors";

export type ResourceState<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "error"; message: string };
/** One independent request owner per panel/query. A cancelled response cannot publish. */
export class Resource<T> {
  private state: ResourceState<T> = { status: "loading" };
  private listeners = new Set<() => void>();
  private abort: AbortController | null = null;
  private generation = 0;
  constructor(private load: (signal: AbortSignal) => Promise<T>) {}
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(state: ResourceState<T>) { this.state = state; this.listeners.forEach(fn => fn()); }
  cancel = () => { ++this.generation; this.abort?.abort(); };
  refresh = async () => {
    this.cancel();
    const generation = this.generation;
    const abort = this.abort = new AbortController();
    this.publish({ status: "loading" });
    try {
      const data = await this.load(abort.signal);
      if (generation === this.generation && !abort.signal.aborted) this.publish({ status: "ready", data });
    } catch (error) {
      if (generation !== this.generation || abort.signal.aborted) return;
      this.publish({ status: "error", message: error instanceof ApiError ? error.message : "Não foi possível carregar os dados. Tente novamente." });
    }
  };
}
