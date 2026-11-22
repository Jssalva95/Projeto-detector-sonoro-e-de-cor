import { lazy, Suspense, useCallback, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/context';
import { Result } from '../dashboard/components';
import { useResource } from '../dashboard/useResource';
import { initialPeriod } from '../dashboard/queries';
import { routeId } from '../equipment/contracts';
import { colors, eventTypes, severities, type Reading, type EventRecord } from './contracts';
import { historyApi, historyPeriod, localTime, localZone, type HistoryQuery } from './api';
const ReadingChart = lazy(() => import('./ReadingChart'));
const PAGE_SIZE = 50; // Existing REST default, not a total or snapshot.

export function EventTable({ events, onSelect }: { events: EventRecord[]; onSelect?: (id: number) => void }) {
  return <div className="table-scroll" tabIndex={0} role="region" aria-label="Histórico de eventos"><table className="history-table">
    <thead><tr><th>Data/hora</th><th>Máquina / dispositivo</th><th>Evento / severidade</th><th>Mensagem</th><th>Reconhecimento</th>{onSelect && <th>Detalhes</th>}</tr></thead>
    <tbody>{events.map(e => <tr key={e.id}><td>{localTime(e.started_at)}<small>Fim: {localTime(e.ended_at)}</small></td>
      <td><Link to={`/machines/${e.machine_id}`}>Máquina {e.machine_id}</Link><small>Dispositivo {e.device_id}</small></td>
      <td>{e.event_type}<small>{e.severity}</small></td><td className="preserve-text">{e.message}</td>
      <td>{e.acknowledged ? `Reconhecido pelo usuário ${e.acknowledged_by}` : 'Não reconhecido'}{e.acknowledged && <small>{localTime(e.acknowledged_at)}</small>}</td>
      {onSelect && <td><button className="secondary" onClick={() => onSelect(e.id)}>Ver evento {e.id}</button></td>}
    </tr>)}</tbody></table></div>;
}
export function ReadingTable({ readings }: { readings: Reading[] }) {
  return <div className="table-scroll" tabIndex={0} role="region" aria-label="Histórico de leituras"><table className="history-table">
    <thead><tr><th>Data/hora</th><th>Máquina / dispositivo</th><th>Cor</th><th>RGB / confiança</th><th>Som / amplitude bruta</th><th>Duração / trigger</th></tr></thead>
    <tbody>{readings.map(r => <tr key={r.id}><td>{localTime(r.timestamp)}</td><td><Link to={`/machines/${r.machine_id}`}>Máquina {r.machine_id}</Link><small>Dispositivo {r.device_id}</small></td>
      <td>{r.color}</td><td>{r.red_value} / {r.green_value} / {r.blue_value}<small>{r.color_confidence}</small></td>
      <td>{r.sound_detected ? 'Detectado' : 'Não detectado'}<small>{r.sound_amplitude} (bruto)</small></td>
      <td>{r.sound_duration_ms} ms<small>{r.sound_trigger === null ? 'Trigger não informado' : r.sound_trigger ? 'Trigger ativo' : 'Trigger inativo'}</small></td>
    </tr>)}</tbody></table></div>;
}
export default function History({ machineId }: { machineId?: number }) {
  const [tab, setTab] = useState<'events' | 'readings'>('events');
  return <section className="panel history-panel"><h2>{machineId ? 'Histórico da máquina' : 'Histórico'}</h2>
    <p className="muted">Horários apresentados em {localZone()}. Eventos e leituras são consultas independentes, sem timeline unificada.</p>
    <div className="actions" role="group" aria-label="Tipo de histórico">
      <button className={tab === 'events' ? '' : 'secondary'} aria-pressed={tab === 'events'} onClick={() => setTab('events')}>Eventos</button>
      <button className={tab === 'readings' ? '' : 'secondary'} aria-pressed={tab === 'readings'} onClick={() => setTab('readings')}>Leituras</button>
    </div><HistoryTab key={`${machineId}-${tab}`} tab={tab} machineId={machineId} />
  </section>;
}
export function HistoryTab({ tab, machineId, onSelect, revision = 0 }: {
  tab: 'events' | 'readings'; machineId?: number; onSelect?: (id: number) => void; revision?: number;
}) {
  const { controller } = useAuth(); const api = useMemo(() => historyApi(controller), [controller]);
  const [initial] = useState(initialPeriod);
  const [start, setStart] = useState(initial.start_date.slice(0,16)), [end, setEnd] = useState(initial.end_date.slice(0,16));
  const [machine, setMachine] = useState(machineId ? String(machineId) : '');
  const [type, setType] = useState(''), [severity, setSeverity] = useState(''), [ack, setAck] = useState('');
  const [color, setColor] = useState(''), [sound, setSound] = useState(''), [error, setError] = useState('');
  const [query, setQuery] = useState<HistoryQuery>({ machine_id: machineId, start_date: initial.start_date, end_date: initial.end_date, offset: 0, limit: PAGE_SIZE });
  const load = useCallback(async (signal: AbortSignal) => tab === 'events' ? { kind: 'events' as const, items: await api.events(query, signal) }
    : { kind: 'readings' as const, items: await api.readings(query, signal) }, [api, tab, query, revision]);
  const { state, refresh } = useResource(load, { machineId: query.machine_id });
  function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const parsedId = machineId ?? (machine ? routeId(machine) : undefined);
      if (parsedId === null) throw new Error('Informe um ID interno positivo e seguro.');
      setQuery({ ...historyPeriod(start, end), machine_id: parsedId, offset: 0, limit: PAGE_SIZE, event_type: type, severity,
        acknowledged: ack === '' ? undefined : ack === 'true', color, sound_detected: sound === '' ? undefined : sound === 'true' }); setError('');
    } catch (error) { setError((error as Error).message); }
  }
  return <><form className="period-filters" onSubmit={submit}>
    {!machineId && <label>Máquina (ID interno, opcional)<input name="history-machine" inputMode="numeric" value={machine} onChange={e => setMachine(e.target.value)} /></label>}
    <label>Início (UTC)<input type="datetime-local" name="history-start" required value={start} onChange={e => setStart(e.target.value)} /></label>
    <label>Fim (UTC)<input type="datetime-local" name="history-end" required value={end} onChange={e => setEnd(e.target.value)} /></label>
    {tab === 'events' ? <>
      <label>Tipo de evento<select value={type} onChange={e => setType(e.target.value)}><option value="">Todos</option>{eventTypes.map(v => <option key={v}>{v}</option>)}</select></label>
      <label>Severidade<select value={severity} onChange={e => setSeverity(e.target.value)}><option value="">Todas</option>{severities.map(v => <option key={v}>{v}</option>)}</select></label>
      <label>Reconhecimento<select value={ack} onChange={e => setAck(e.target.value)}><option value="">Todos</option><option value="true">Reconhecidos</option><option value="false">Não reconhecidos</option></select></label>
    </> : <>
      <label>Cor<select value={color} onChange={e => setColor(e.target.value)}><option value="">Todas</option>{colors.map(v => <option key={v}>{v}</option>)}</select></label>
      <label>Som<select value={sound} onChange={e => setSound(e.target.value)}><option value="">Todos</option><option value="true">Detectado</option><option value="false">Não detectado</option></select></label>
    </>}<button type="submit">Aplicar filtros</button><button type="button" className="secondary" onClick={() => { void refresh(); }}>Atualizar histórico</button>
  </form>{error && <p role="alert">{error}</p>}
    <p className="muted">Período aplicado: {localTime(query.start_date ?? null)} até {localTime(query.end_date ?? null)} · limites inclusivos.</p>
    <Result state={state} retry={refresh}>{data => <>
      {!data.items.length ? <p className="empty-state">Nenhum registro nesta página para os filtros aplicados.</p> : data.kind === 'events' ? <EventTable events={data.items} onSelect={onSelect} /> : <>
        <h3>Amplitude bruta no tempo</h3><p className="muted">Somente as leituras desta página. Cada ponto é uma leitura; amplitude não representa dB calibrados.</p>
        <Suspense fallback={<p role="status">Carregando gráfico…</p>}><ReadingChart readings={data.items} /></Suspense><ReadingTable readings={data.items} />
      </>}
      <div className="pagination"><p>{data.items.length} registro(s) nesta página · início na posição {(query.offset ?? 0) + 1}. A API não fornece total.</p>
        <div className="actions"><button className="secondary" disabled={!query.offset} onClick={() => setQuery({ ...query, offset: Math.max(0, (query.offset ?? 0) - PAGE_SIZE) })}>Anterior</button>
          <button className="secondary" disabled={data.items.length < PAGE_SIZE} onClick={() => setQuery({ ...query, offset: (query.offset ?? 0) + PAGE_SIZE })}>Próxima</button></div>
      </div><p className="muted">Novos registros podem deslocar as páginas entre consultas.</p>
    </>}</Result>
  </>;
}
