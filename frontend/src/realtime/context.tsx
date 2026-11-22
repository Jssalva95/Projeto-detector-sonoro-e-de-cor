import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import type { EventsConnection } from './connection';
import type { UpdateScope, UpdateTarget, LiveUpdates } from './updates';
import { Link } from 'react-router-dom';
import { localTime } from '../history/api';

const Context = createContext<EventsConnection | null>(null);
export function useLiveTarget(target: UpdateTarget, scope?: UpdateScope) {
  const updates = useContext(Context)?.updates;
  const enabled = scope !== undefined, machineId = scope?.machineId, eventId = scope?.eventId;
  useEffect(() => {
    if (enabled && updates) return updates.register(target, { machineId, eventId });
  }, [updates, target, enabled, machineId, eventId]);
}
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
    {connection.updates && <UpdatesStatus updates={connection.updates} />}
    <p className="muted">A conexão não indica o estado das máquinas. Eventos de cor/som e reconhecimentos também exigem atualização manual.</p>
    {(state.status === 'interrupted' || state.status === 'error') && <button className="secondary" onClick={connection.retry}>Reconectar eventos</button>}
  </section>;
}
function UpdatesStatus({ updates }: { updates: LiveUpdates }) {
  const state = useSyncExternalStore(updates.subscribe, updates.getSnapshot, updates.getSnapshot);
  const messages = { offline: 'Atualização automática interrompida; consulte os dados manualmente.', idle: 'Nenhuma consulta ativa para atualizar.',
    syncing: 'Atualizando consultas por REST…', ready: 'Consultas ativas atualizadas; cada bloco reflete seu próprio instante.',
    error: 'Uma ou mais consultas não foram atualizadas.' };
  return <>
    <p role="status" className="sync-status">{messages[state.status]}</p>
    {state.status === 'error' && <button className="secondary" onClick={updates.retry}>Atualizar consultas</button>}
    {state.fault && <div className="fault-notice" role="status">
      <strong>Nova ocorrência de falha recebida</strong>
      <p>Máquina {state.fault.machine_id} · evento {state.fault.event_id} · {localTime(state.fault.timestamp)} · {state.fault.severity}</p>
      <div className="actions"><Link to={`/machines/${state.fault.machine_id}`}>Consultar máquina</Link>
        <button className="secondary" onClick={updates.dismissFault}>Dispensar aviso</button></div>
      <small>Última notificação recebida; consulte o estado atual da máquina.</small>
    </div>}
  </>;
}
