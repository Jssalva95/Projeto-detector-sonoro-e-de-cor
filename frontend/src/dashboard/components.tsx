import type { ReactNode } from "react";
import type { Status } from "./contracts";
import type { ResourceState } from "./resource";

export const statusLabels: Record<Status, string> = {
  NORMAL: "Normal", FAULT: "Em falha", OFFLINE: "Offline", MAINTENANCE: "Manutenção", UNKNOWN: "Desconhecido",
};
export function utc(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}
export function AsOf({ value }: { value: string }) {
  return <p className="as-of">Consulta: <time dateTime={value}>{utc(value)} UTC</time></p>;
}
export function StatusBadge({ status }: { status: Status }) {
  return <span className={`status-badge status-${status.toLowerCase()}`}>
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
      {status === "NORMAL" ? <path d="m2 8 4 4 8-8" /> : status === "FAULT" ? <><path d="m8 1 7 13H1Z" /><path d="M8 5v4m0 2v1" /></> :
        status === "MAINTENANCE" ? <><path d="M5 2v12M11 2v12" /></> : status === "OFFLINE" ? <path d="M2 8h12" /> :
          <><circle cx="8" cy="8" r="6" /><path d="M6 6a2 2 0 1 1 3 2l-1 1m0 2v1" /></>}
    </svg>{statusLabels[status]}
  </span>;
}
export function Result<T>({ state, retry, children }: {
  state: ResourceState<T>; retry: () => Promise<void>; children: (data: T) => ReactNode;
}) {
  if (state.status === "loading") return <p className="loading-state" role="status">Carregando dados…</p>;
  if (state.status === "error") return <div className="error-state"><p role="alert">{state.message}</p>
    <button className="secondary" onClick={() => { void retry(); }}>Tentar novamente</button></div>;
  return <>{state.refreshing && <p role="status">Atualizando dados…</p>}
    {state.refreshError && <div className="error-state"><p role="alert">{state.refreshError} Dados anteriores mantidos; atualização pendente.</p>
      <button className="secondary" onClick={() => { void retry(); }}>Tentar novamente</button></div>}
    {children(state.data)}</>;
}
