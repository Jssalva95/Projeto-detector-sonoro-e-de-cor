import { lazy, Suspense, useCallback, useMemo, useState, type FormEvent } from "react";
import { useAuth } from "../auth/context";
import { Link } from "react-router-dom";
import { statuses, reasons, type Bucket, type Status } from "./contracts";
import { dashboardApi, initialPeriod, periodQuery, type MachineQuery } from "./queries";
import { AsOf, Result, StatusBadge, statusLabels, utc } from "./components";
import { useResource } from "./useResource";

const EventChart = lazy(() => import("./EventChart"));
type DashboardApi = ReturnType<typeof dashboardApi>;

function SummaryPanel({ api, revision }: { api: DashboardApi; revision: number }) {
  const load = useCallback((signal: AbortSignal) => api.summary(signal), [api, revision]);
  const { state, refresh } = useResource(load, {});
  return <section aria-labelledby="summary-title" className="dashboard-summary">
    <h2 id="summary-title">Resumo operacional</h2>
    <Result state={state} retry={refresh}>{data => <>
      <div className="metric-grid">
        <div className="metric metric-total"><span>Total de máquinas</span><strong>{data.total_machines}</strong></div>
        <div className="metric"><StatusBadge status="NORMAL" /><strong>{data.normal}</strong></div>
        <div className="metric"><StatusBadge status="FAULT" /><strong>{data.fault}</strong></div>
        <div className="metric"><StatusBadge status="OFFLINE" /><strong>{data.offline}</strong></div>
        <div className="metric"><StatusBadge status="MAINTENANCE" /><strong>{data.maintenance}</strong></div>
        <div className="metric"><StatusBadge status="UNKNOWN" /><strong>{data.unknown}</strong></div>
        <div className="metric metric-critical"><span>Eventos críticos · últimas 24h</span><strong>{data.critical_events_24h}</strong></div>
      </div>
      {data.total_machines === 0 && <p className="empty-state">Nenhuma máquina cadastrada.</p>}
      <AsOf value={data.as_of} />
    </>}</Result>
  </section>;
}

function PeriodPanel({ api, revision }: { api: DashboardApi; revision: number }) {
  const [query, setQuery] = useState(initialPeriod);
  const [start, setStart] = useState(query.start_date.slice(0, 16));
  const [end, setEnd] = useState(query.end_date.slice(0, 16));
  const [bucket, setBucket] = useState<Bucket>(query.bucket);
  const [error, setError] = useState("");
  const load = useCallback((signal: AbortSignal) => api.period(query, signal), [api, query, revision]);
  const { state, refresh } = useResource(load, {});
  function submit(event: FormEvent) {
    event.preventDefault();
    try { setQuery(periodQuery(start, end, bucket)); setError(""); }
    catch (error) { setError(error instanceof Error ? error.message : "Período inválido."); }
  }
  function lastDay() {
    const next = initialPeriod();
    setStart(next.start_date.slice(0, 16)); setEnd(next.end_date.slice(0, 16)); setBucket(next.bucket); setQuery(next); setError("");
  }
  return <section className="panel dashboard-panel" aria-labelledby="period-title">
    <h2 id="period-title">Eventos por período</h2>
    <p className="muted">Todas as máquinas, tipos e severidades. Horários em UTC; até 200 intervalos.</p>
    <form className="period-filters" onSubmit={submit} aria-describedby="period-error">
      <div><label htmlFor="period-start">Início (UTC)</label><input id="period-start" type="datetime-local" required value={start} onChange={e => setStart(e.target.value)} /></div>
      <div><label htmlFor="period-end">Fim (UTC)</label><input id="period-end" type="datetime-local" required value={end} onChange={e => setEnd(e.target.value)} /></div>
      <div><label htmlFor="period-bucket">Agrupar por</label><select id="period-bucket" value={bucket} onChange={e => setBucket(e.target.value as Bucket)}>
        <option value="hour">Hora</option><option value="day">Dia</option></select></div>
      <button type="submit">Aplicar período</button><button type="button" className="secondary" onClick={lastDay}>Últimas 24h</button>
    </form>
    <p id="period-error" role={error ? "alert" : undefined} className={error ? "error-text" : undefined}>{error}</p>
    <Result state={state} retry={refresh}>{data => <>
      <p className="period-caption">Período exibido: {utc(data.start_date)} até {utc(data.end_date)} UTC · {data.bucket === "hour" ? "por hora" : "por dia"}</p>
      {data.items.every(item => item.count === 0) && <p className="empty-state">Nenhum evento neste período.</p>}
      <Suspense fallback={<p role="status">Carregando gráfico…</p>}><EventChart period={data} /></Suspense>
      <details className="chart-data"><summary>Consultar valores do gráfico</summary>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Valores por intervalo">
          <table><caption>Intervalos em UTC: início inclusivo e fim exclusivo.</caption>
            <thead><tr><th scope="col">Início</th><th scope="col">Fim</th><th scope="col">Eventos</th></tr></thead>
            <tbody>{data.items.map(item => <tr key={item.start}><td>{utc(item.start)}</td><td>{utc(item.end)}</td><td>{item.count}</td></tr>)}</tbody>
          </table>
        </div>
      </details><AsOf value={data.as_of} />
    </>}</Result>
  </section>;
}

function MachinesPanel({ api, revision }: { api: DashboardApi; revision: number }) {
  const [query, setQuery] = useState<MachineQuery>({ status: "", offset: 0 });
  const load = useCallback((signal: AbortSignal) => api.machines(query, signal), [api, query, revision]);
  const { state, refresh } = useResource(load, {});
  return <section className="panel dashboard-panel" aria-labelledby="machines-title">
    <div className="section-heading"><div><h2 id="machines-title">Estado das máquinas</h2>
      <p className="muted">Estado calculado pelo servidor a partir das evidências disponíveis.</p></div>
      <div><label htmlFor="machine-status">Estado operacional</label><select id="machine-status" value={query.status}
        onChange={e => setQuery({ status: e.target.value as Status | "", offset: 0 })}>
        <option value="">Todos os estados</option>{statuses.map(status => <option value={status} key={status}>{statusLabels[status]}</option>)}
      </select></div>
    </div>
    <Result state={state} retry={refresh}>{data => <>
      {data.items.length === 0 ? <p className="empty-state">Nenhuma máquina nesta página para o filtro selecionado.</p> :
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Máquinas e estado operacional">
          <table className="machine-table"><caption className="sr-only">Máquinas ordenadas pelo ID interno</caption>
            <thead><tr><th scope="col">Máquina</th><th scope="col">Localização</th><th scope="col">Estado</th><th scope="col">Motivo</th></tr></thead>
            <tbody>{data.items.map(machine => <tr key={machine.machine_id}>
              <th scope="row"><Link to={`/machines/${machine.machine_id}`}>{machine.name}</Link><small>Série: {machine.serial_number}</small></th>
              <td>Bloco: {machine.block}<small>Corredor: {machine.corridor}</small></td>
              <td><StatusBadge status={machine.operational_status ?? "UNKNOWN"} /></td><td>{reasons[machine.reason]}</td>
            </tr>)}</tbody>
          </table>
        </div>}
      <div className="pagination"><p>{data.total} máquina(s) no filtro · {data.items.length ? `${data.offset + 1}–${data.offset + data.items.length}` : "0"} nesta página</p>
        <div className="actions"><button className="secondary" disabled={data.offset === 0} onClick={() => setQuery({ ...query, offset: Math.max(0, data.offset - data.limit) })}>Anterior</button>
          <button className="secondary" disabled={data.offset + data.items.length >= data.total || data.items.length === 0}
            onClick={() => setQuery({ ...query, offset: data.offset + data.limit })}>Próxima</button>
          {data.offset > 0 && data.items.length === 0 && <button className="secondary" onClick={() => setQuery({ ...query, offset: 0 })}>Primeira página</button>}
        </div>
      </div><AsOf value={data.as_of} />
    </>}</Result>
  </section>;
}

export default function Dashboard() {
  const { controller } = useAuth();
  const api = useMemo(() => dashboardApi(controller), [controller]);
  const [revision, setRevision] = useState(0);
  return <div className="dashboard">
    <div className="section-heading"><div><p className="eyebrow">Monitoramento</p><h1>Visão geral</h1>
      <p className="muted">Consulte o estado das máquinas e a distribuição dos eventos.</p></div>
      <button className="secondary" onClick={() => setRevision(value => value + 1)}>Atualizar dados</button>
    </div>
    <SummaryPanel api={api} revision={revision} />
    <PeriodPanel api={api} revision={revision} />
    <MachinesPanel api={api} revision={revision} />
    <p className="muted dashboard-footnote">Eventos de falha e disponibilidade solicitam novas consultas. Cada bloco informa o horário da própria consulta; resultados podem refletir momentos diferentes. O período aplicado é preservado.</p>
  </div>;
}
