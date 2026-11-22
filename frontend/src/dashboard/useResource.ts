import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Resource } from "./resource";
import { useLiveTarget } from '../realtime/context';
import type { UpdateScope, UpdateTarget } from '../realtime/updates';

export function useResource<T>(load: (signal: AbortSignal) => Promise<T>, scope?: UpdateScope) {
  const resource = useMemo(() => new Resource(load), [load]);
  const state = useSyncExternalStore(resource.subscribe, resource.getSnapshot, resource.getSnapshot);
  useEffect(() => { void resource.refresh(); return resource.cancel; }, [resource]);
  const target = useMemo<UpdateTarget>(() => ({
    refresh: resource.refreshBackground, subscribe: resource.subscribe,
    status: () => {
      const current = resource.getSnapshot();
      return current.status !== 'ready' ? current.status : current.refreshing ? 'loading' : current.refreshError ? 'error' : 'ready';
    },
  }), [resource]);
  useLiveTarget(target, scope);
  return { state, refresh: resource.refresh };
}
