import { useState, type FormEvent } from "react";
import { changedFields, routeId, validateTextFields, type DeviceRecord, type MachineRecord, type MachineData, type DeviceData } from "./contracts";
import type { EquipmentApi } from "./api";
import { useMutation } from "./mutation";
import { statusLabels } from "../dashboard/components";

function NullableText({ label, value, set }: { label: string; value: string | null; set: (value: string | null) => void }) {
  return <div><label>{label}<input value={value ?? ""} disabled={value === null} onChange={e => set(e.target.value)} /></label>
    <label className="check-label"><input type="checkbox" checked={value === null} onChange={e => set(e.target.checked ? null : "")} />Sem valor ({label.toLowerCase()})</label></div>;
}
export function MachineForm({ machine, api, done, cancel }: { machine?: MachineRecord; api: EquipmentApi; done: (id: number) => void; cancel: () => void }) {
  const [fields, setFields] = useState({ name: machine?.name ?? "", serial_number: machine?.serial_number ?? "", block: machine?.block ?? "", corridor: machine?.corridor ?? "", description: machine?.description ?? null, status: machine?.status ?? "" });
  const [validation, setValidation] = useState("");
  const mutation = useMutation();
  // Keep the resulting ID in the operation's success path; no resubmission after network ambiguity.
  async function save(event: FormEvent) {
    event.preventDefault();
    try { validateTextFields(fields); if (!fields.status) throw new Error("Selecione o status cadastral."); }
    catch (error) { setValidation((error as Error).message); return; }
    setValidation("");
    let savedId = 0;
    const payload = fields as MachineData;
    await mutation.run(async () => { savedId = (await api.saveMachine(machine?.id ?? null, machine ? changedFields<MachineData>(machine, payload) : payload)).id; }, () => done(savedId));
  }
  return <section className="panel editor" aria-label={machine ? "Editar máquina" : "Nova máquina"}>
    <h2>{machine ? "Editar máquina" : "Nova máquina"}</h2>
    <p className="muted">Status cadastral é uma informação administrativa. O estado operacional é calculado separadamente pelo servidor.</p>
    <form onSubmit={save}><fieldset disabled={mutation.busy || !!mutation.failure?.uncertain}>
      <div className="form-grid">{([['name','Nome'], ['serial_number','Número de série'], ['block','Bloco'], ['corridor','Corredor']] as const).map(([key,label]) =>
        <label key={key}>{label}<input name={key} value={fields[key]} onChange={e => setFields({ ...fields, [key]: e.target.value })} /></label>)}
        <label>Status cadastral<select name="status" required value={fields.status} onChange={e => setFields({ ...fields, status: e.target.value })}>
          <option value="">Selecione</option>{(['NORMAL','FAULT','OFFLINE','MAINTENANCE'] as const).map(s => <option value={s} key={s}>{statusLabels[s]}</option>)}</select></label>
        <NullableText label="Descrição" value={fields.description} set={description => setFields({ ...fields, description })} />
      </div><button type="submit">{mutation.busy ? "Salvando…" : "Salvar máquina"}</button>
    </fieldset>
      {(validation || mutation.failure) && <p role="alert">{validation || mutation.failure?.message}</p>}
      <button type="button" className="secondary" disabled={mutation.busy} onClick={cancel}>Fechar formulário</button>
    </form>
  </section>;
}
export function DeviceForm({ device, machineId, machines, api, done, cancel }: {
  device?: DeviceRecord; machineId: number; machines: MachineRecord[]; api: EquipmentApi; done: () => void; cancel: () => void;
}) {
  const [fields, setFields] = useState<DeviceData>({ machine_id: device?.machine_id ?? machineId, device_uid: device?.device_uid ?? "",
    device_name: device?.device_name ?? "", firmware_version: device?.firmware_version ?? null, is_active: device?.is_active ?? true });
  const [validation, setValidation] = useState(""); const mutation = useMutation();
  async function save(event: FormEvent) {
    event.preventDefault();
    try { validateTextFields(fields); if (!routeId(String(fields.machine_id))) throw new Error("Selecione uma máquina válida."); }
    catch (error) { setValidation((error as Error).message); return; }
    setValidation("");
    await mutation.run(() => api.saveDevice(device?.id ?? null, device ? changedFields<DeviceData>(device, fields) : fields), done);
  }
  return <section className="panel editor" aria-label={device ? "Editar dispositivo" : "Novo dispositivo"}>
    <h3>{device ? "Editar dispositivo" : "Novo dispositivo"}</h3>
    <form onSubmit={save}><fieldset disabled={mutation.busy || !!mutation.failure?.uncertain}><div className="form-grid">
      <label>Máquina associada<select name="machine_id" value={fields.machine_id} onChange={e => setFields({ ...fields, machine_id: Number(e.target.value) })}>
        {machines.map(m => <option key={m.id} value={m.id}>{m.name} · {m.serial_number} (ID {m.id})</option>)}</select></label>
      <label>UID do dispositivo<input name="device_uid" value={fields.device_uid} onChange={e => setFields({ ...fields, device_uid: e.target.value })} /></label>
      <label>Nome do dispositivo<input name="device_name" value={fields.device_name} onChange={e => setFields({ ...fields, device_name: e.target.value })} /></label>
      <NullableText label="Versão do firmware" value={fields.firmware_version} set={firmware_version => setFields({ ...fields, firmware_version })} />
      <label className="check-label"><input type="checkbox" name="is_active" checked={fields.is_active} onChange={e => setFields({ ...fields, is_active: e.target.checked })} />Ativo</label>
    </div>
      {device && fields.machine_id !== device.machine_id && <p className="notice">A reassociação altera o vínculo atual. Leituras e eventos anteriores permanecem ligados à máquina da ocorrência.</p>}
      <button type="submit">{mutation.busy ? "Salvando…" : "Salvar dispositivo"}</button></fieldset>
      {(validation || mutation.failure) && <p role="alert">{validation || mutation.failure?.message}</p>}
      <button type="button" className="secondary" disabled={mutation.busy} onClick={cancel}>Fechar formulário</button>
    </form>
  </section>;
}
export function DeleteConfirmation({ name, operation, done, cancel }: { name: string; operation: () => Promise<void>; done: () => void; cancel: () => void }) {
  const mutation = useMutation();
  return <section className="notice" aria-label="Confirmar exclusão"><h3>Excluir {name}?</h3>
    <p>A exclusão é permanente e só é permitida quando não existem vínculos. Nenhum histórico será removido.</p>
    {mutation.failure && <p role="alert">{mutation.failure.message}</p>}
    <div className="actions"><button disabled={mutation.busy || !!mutation.failure?.uncertain} onClick={() => { void mutation.run(operation, done); }}>Confirmar exclusão</button>
      <button className="secondary" disabled={mutation.busy} onClick={cancel}>Cancelar</button></div>
  </section>;
}
