import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import type { EventsConnection } from './connection';

const Context = createContext<EventsConnection | null>(null);
export function EventsConnectionProvider({ connection, children }: { connection: EventsConnection; children: ReactNode }) {
  useEffect(() => { connection.start(); return connection.stop; }, [connection]);
  return <Context.Provider value={connection}>{children}</Context.Provider>;
}
export function ConnectionStatus() {
  const connection = useContext(Context);
  if (!connection) return null;
  return <Status connection={connection} />;
}
function Status({ connection }: { connection: EventsConnection }) {
  const state = useSyncExternalStore(connection.subscribe, connection.getSnapshot, connection.getSnapshot);
  return <section className="connection-status" aria-label="Conexão de eventos">
    <p role="status" aria-live="polite">{state.message}</p>
    <p className="muted">As listas continuam com atualização manual. A conexão não indica o estado das máquinas.</p>
    {(state.status === 'interrupted' || state.status === 'error') && <button className="secondary" onClick={connection.retry}>Reconectar eventos</button>}
  </section>;
}
