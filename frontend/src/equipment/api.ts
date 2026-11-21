import type { SessionController } from "../auth/session";
import { decodeDevice, decodeDeviceList, decodeMachine, decodeMachineList, decodeOperational,
  type DeviceData, type MachineData } from "./contracts";

export function equipmentApi(session: SessionController) {
  return {
    machines: (signal: AbortSignal) => session.request("/api/v1/machines", decodeMachineList, { signal }),
    machine: (id: number, signal: AbortSignal) => session.request(`/api/v1/machines/${id}`, decodeMachine, { signal }),
    devices: (signal: AbortSignal) => session.request("/api/v1/devices", decodeDeviceList, { signal }),
    operational: (machineId: number, signal: AbortSignal) => session.request("/api/v1/dashboard/machine-status", decodeOperational,
      { signal, query: { machine_id: machineId } }),
    saveMachine: (id: number | null, data: Partial<MachineData>) => session.request(id === null ? "/api/v1/machines" : `/api/v1/machines/${id}`,
      decodeMachine, { method: id === null ? "POST" : "PATCH", body: { ...data } }),
    saveDevice: (id: number | null, data: Partial<DeviceData>) => session.request(id === null ? "/api/v1/devices" : `/api/v1/devices/${id}`,
      decodeDevice, { method: id === null ? "POST" : "PATCH", body: { ...data } }),
    deleteMachine: (id: number) => session.requestNoContent(`/api/v1/machines/${id}`, { method: "DELETE" }),
    deleteDevice: (id: number) => session.requestNoContent(`/api/v1/devices/${id}`, { method: "DELETE" }),
  };
}
export type EquipmentApi = ReturnType<typeof equipmentApi>;
