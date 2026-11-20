import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Resource } from "./resource";

export function useResource<T>(load: (signal: AbortSignal) => Promise<T>) {
  const resource = useMemo(() => new Resource(load), [load]);
  const state = useSyncExternalStore(resource.subscribe, resource.getSnapshot, resource.getSnapshot);
  useEffect(() => { void resource.refresh(); return resource.cancel; }, [resource]);
  return { state, refresh: resource.refresh };
}
