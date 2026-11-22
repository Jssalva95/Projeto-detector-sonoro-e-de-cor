import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../auth/context';
import { Result, StatusBadge } from '../dashboard/components';
import { reasons } from '../dashboard/contracts';
import { useResource } from '../dashboard/useResource';
import History, { EventTable, ReadingTable } from '../history/History';
import { historyApi, localTime, localZone } from '../history/api';
import { equipmentApi, type EquipmentApi } from './api';
import { routeId, type DeviceRecord, type MachineRecord } from './contracts';
import { DeleteConfirmation, DeviceForm, MachineForm } from './forms';

export function latestHeartbeat(devices: DeviceRecord[], machineId: number): string | null {
  return devices.filter(d => d.machine_id === machineId && d.last_seen_at !== null)
    .reduce<string | null>((latest, d) => !latest || Date.parse(d.last_seen_at!) > Date.parse(latest) ? d.last_seen_at : latest, null);
}
function useEquipment() {
  const { controller, user } = useAuth();
  return { api: useMemo(() => equipmentApi(controller), [controller]), admin: user?.role === 'ADMIN' };
}
export function MachinesPage() {
  const { api, admin } = useEquipment(), navigate = useNavigate();
  const [creating, setCreating] = useState(false), [search, setSearch] = useState('');
  const load = useCallback(async (signal: AbortSignal) => {
    const [machines, devices] = await Promise.all([api.machines(signal), api.devices(signal)]); return { machines, devices };
  }, [api]);
  const { state, refresh } = useResource(load);
  return <div className="equipment-page"><div className="section-heading"><div><h1>Máquinas</h1>
    <p className="muted">Cadastro e último heartbeat dos dispositivos atualmente associados.</p></div>
    <div className="actions"><button className="secondary" onClick={() => { void refresh(); }}>Atualizar cadastro</button>
      {admin && <button onClick={() => setCreating(true)}>Nova máquina</button>}</div></div>
    {creating && admin && <MachineForm api={api} done={id => navigate(`/machines/${id}`)} cancel={() => setCreating(false)} />}
    <section className="panel"><label htmlFor="machine-search">Buscar por nome, série ou localização</label>
      <input id="machine-search" value={search} onChange={e => setSearch(e.target.value)} />
      <p className="muted">O status abaixo é cadastral. Consulte os detalhes para ver o estado operacional e suas evidências. Horários em {localZone()}.</p>
      <Result state={state} retry={refresh}>{data => {
        const term = search.toLocaleLowerCase();
        const rows = data.machines.filter(m => [m.name,m.serial_number,m.block,m.corridor].some(v => v.toLocaleLowerCase().includes(term)));
        return <>{!rows.length ? <p className="empty-state">Nenhuma máquina encontrada.</p> : <div className="table-scroll" tabIndex={0} role="region" aria-label="Cadastro de máquinas">
          <table className="equipment-table"><thead><tr><th>Nome / série</th><th>Localização</th><th>Status cadastral</th><th>Último heartbeat</th><th>Ações</th></tr></thead>
            <tbody>{rows.map(m => <tr key={m.id}><th scope="row">{m.name}<small>{m.serial_number}</small></th><td>Bloco: {m.block}<small>Corredor: {m.corridor}</small></td>
              <td><StatusBadge status={m.status} /></td><td>{localTime(latestHeartbeat(data.devices, m.id))}</td><td><Link to={`/machines/${m.id}`}>Ver detalhes<span className="sr-only"> de {m.name}</span></Link></td>
            </tr>)}</tbody></table></div>}
          <p className="muted">{rows.length} de {data.machines.length} máquinas no cadastro. Busca local sobre a lista retornada pela API, sem paginação.</p>
        </>;
      }}</Result>
    </section></div>;
}
export function MachineDetailPage() {
  const { id } = useParams(), parsed = routeId(id);
  if (parsed === null) return <section className="panel"><h1>ID de máquina inválido</h1><Link to="/machines">Voltar às máquinas</Link></section>;
  return <MachineDetail key={parsed} id={parsed} />;
}
function MachineDetail({ id }: { id: number }) {
  const { api, admin } = useEquipment(), navigate = useNavigate();
  const [editing, setEditing] = useState(false), [deleting, setDeleting] = useState(false), [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  const load = useCallback((signal: AbortSignal) => api.machine(id, signal), [api, id, revision]);
  const { state, refresh } = useResource(load);
  function updated() { setEditing(false); setMessage('Cadastro salvo.'); setRevision(v => v + 1); }
  return <div className="equipment-page"><Link to="/machines">Voltar às máquinas</Link>
    <Result state={state} retry={refresh}>{machine => <>
      <div className="section-heading"><div><h1>{machine.name || `Máquina ${machine.id}`}</h1><p>Série: {machine.serial_number} · ID interno: {machine.id}</p></div>
        <div className="actions"><button className="secondary" onClick={() => { setMessage(''); setRevision(v => v + 1); }}>Atualizar detalhes</button>
          {admin && <><button onClick={() => { setEditing(true); setDeleting(false); }}>Editar máquina</button>
            <button className="secondary" onClick={() => { setDeleting(true); setEditing(false); }}>Excluir máquina</button></>}</div>
      </div>{message && <p role="status">{message}</p>}
      {editing && admin && <MachineForm key={machine.updated_at} machine={machine} api={api} done={updated} cancel={() => setEditing(false)} />}
      {deleting && admin && <DeleteConfirmation name={machine.name} operation={() => api.deleteMachine(id)} done={() => navigate('/machines')} cancel={() => setDeleting(false)} />}
      <section className="panel"><h2>Cadastro</h2><dl className="detail-grid"><div><dt>Status cadastral</dt><dd><StatusBadge status={machine.status} /></dd></div>
        <div><dt>Localização</dt><dd>Bloco: {machine.block} · Corredor: {machine.corridor}</dd></div><div><dt>Descrição</dt><dd className="preserve-text">{machine.description === null ? 'Não informada' : machine.description}</dd></div>
        <div><dt>Atualizado em ({localZone()})</dt><dd>{localTime(machine.updated_at)}</dd></div></dl></section>
      <DetailData key={revision} machine={machine} api={api} admin={admin} />
      <History key={`history-${revision}`} machineId={id} />
    </>}</Result>
  </div>;
}
function DetailData({ machine, api, admin }: { machine: MachineRecord; api: EquipmentApi; admin: boolean }) {
  const { controller } = useAuth(), history = useMemo(() => historyApi(controller), [controller]);
  const [revision, setRevision] = useState(0);
  const loadOperational = useCallback((signal: AbortSignal) => api.operational(machine.id, signal), [api, machine.id, revision]);
  const operational = useResource(loadOperational, { machineId: machine.id });
  const loadLatest = useCallback(async (signal: AbortSignal) => {
    const [readings, events] = await Promise.all([history.readings({ machine_id: machine.id, limit: 1 }, signal), history.events({ machine_id: machine.id, limit: 1 }, signal)]);
    return { readings, events };
  }, [history, machine.id]);
  const latest = useResource(loadLatest, { machineId: machine.id });
  return <>
    <section className="panel"><h2>Estado operacional</h2><Result state={operational.state} retry={operational.refresh}>{data => data ? <>
      <StatusBadge status={data.operational_status ?? 'UNKNOWN'} /><p>{reasons[data.reason]}</p>
      <p>Disponibilidade: {data.availability}. Heartbeat isolado não comprova conectividade nem recuperação.</p>
      {data.device_evidence.length > 0 && <ul>{data.device_evidence.map(d => <li key={d.device_id}>Dispositivo {d.device_id}: {d.availability} · último heartbeat: {localTime(d.last_seen_at)}</li>)}</ul>}
    </> : <p>Nenhuma evidência retornada para esta máquina. Atualize o cadastro.</p>}</Result></section>
    <section className="panel"><h2>Última leitura e último evento</h2><p className="muted">Últimas ocorrências por horário, sem o filtro de período do histórico. Horários em {localZone()}.</p>
      <Result state={latest.state} retry={latest.refresh}>{data => <><h3>Última leitura</h3>{data.readings.length ? <ReadingTable readings={data.readings} /> : <p>Nenhuma leitura registrada.</p>}
        <h3>Último evento</h3>{data.events.length ? <EventTable events={data.events} /> : <p>Nenhum evento registrado.</p>}</>}</Result>
    </section>
    <Devices machineId={machine.id} api={api} admin={admin} changed={() => setRevision(v => v + 1)} />
  </>;
}
function Devices({ machineId, api, admin, changed }: { machineId: number; api: EquipmentApi; admin: boolean; changed: () => void }) {
  const [editor, setEditor] = useState<DeviceRecord | 'new' | null>(null), [deleting, setDeleting] = useState<DeviceRecord | null>(null);
  const [message, setMessage] = useState('');
  const load = useCallback(async (signal: AbortSignal) => {
    const [devices, machines] = await Promise.all([api.devices(signal), api.machines(signal)]);
    return { devices: devices.filter(d => d.machine_id === machineId), machines };
  }, [api, machineId]);
  const { state, refresh } = useResource(load);
  function updated() { setEditor(null); setDeleting(null); setMessage('Operação confirmada. Lista atualizada.'); void refresh(); changed(); }
  return <section className="panel"><div className="section-heading"><h2>Dispositivos associados</h2>
    <div className="actions"><button className="secondary" onClick={() => { void refresh(); changed(); }}>Atualizar dispositivos</button>
      {admin && <button onClick={() => { setEditor('new'); setDeleting(null); }}>Novo dispositivo</button>}</div></div>
    <p className="muted">Ativo é uma configuração de cadastro, não uma confirmação de conexão. Horários em {localZone()}.</p>
    {message && <p role="status">{message}</p>}
    <Result state={state} retry={refresh}>{data => <>
      {editor && admin && <DeviceForm key={editor === 'new' ? 'new' : editor.id} device={editor === 'new' ? undefined : editor} machineId={machineId} machines={data.machines} api={api} done={updated} cancel={() => setEditor(null)} />}
      {deleting && admin && <DeleteConfirmation name={deleting.device_name} operation={() => api.deleteDevice(deleting.id)} done={updated} cancel={() => setDeleting(null)} />}
      {!data.devices.length ? <p className="empty-state">Nenhum dispositivo associado.</p> : <div className="table-scroll" tabIndex={0} role="region" aria-label="Dispositivos associados">
        <table className="equipment-table"><thead><tr><th>Dispositivo / UID</th><th>Firmware</th><th>Cadastro</th><th>Último heartbeat</th>{admin && <th>Ações</th>}</tr></thead>
          <tbody>{data.devices.map(d => <tr key={d.id}><th scope="row">{d.device_name}<small>{d.device_uid} · ID {d.id}</small></th><td>{d.firmware_version === null ? 'Não informado' : d.firmware_version}</td>
            <td>{d.is_active ? 'Ativo' : 'Inativo'}</td><td>{localTime(d.last_seen_at)}</td>{admin && <td><div className="actions">
              <button className="secondary" onClick={() => { setEditor(d); setDeleting(null); }}>Editar<span className="sr-only"> {d.device_name}</span></button>
              <button className="secondary" onClick={() => { setDeleting(d); setEditor(null); }}>Excluir<span className="sr-only"> {d.device_name}</span></button>
            </div></td>}</tr>)}</tbody></table></div>}
    </>}</Result>
  </section>;
}
