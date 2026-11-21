import { count, record, string, timestamp, decodeMachines, type Machine, type Status } from "../dashboard/contracts";
export type RegisteredStatus = Exclude<Status, "UNKNOWN">;
export interface MachineData { name: string; serial_number: string; block: string; corridor: string; description: string | null; status: RegisteredStatus }
export interface MachineRecord extends MachineData { id: number; created_at: string; updated_at: string }
export interface DeviceData { machine_id: number; device_uid: string; device_name: string; firmware_version: string | null; is_active: boolean }
export interface DeviceRecord extends DeviceData { id: number; created_at: string; updated_at: string; last_seen_at: string | null }
export interface DeviceState { device_id: number; availability: "ONLINE" | "OFFLINE" | "UNKNOWN"; last_seen_at: string | null }
export interface Operational extends Machine { availability: DeviceState["availability"]; device_evidence: DeviceState[] }
export function invalid(): never { throw new Error("Invalid equipment response"); }
export function id(value: unknown): number { const n = count(value); return n > 0 ? n : invalid(); }
export function routeId(value: string | undefined): number | null {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const n = Number(value); return Number.isSafeInteger(n) ? n : null;
}
export function bool(value: unknown): boolean { return typeof value === "boolean" ? value : invalid(); }
export function nullable<T>(value: unknown, decode: (value: unknown) => T): T | null { return value === null ? null : decode(value); }
export function text(value: unknown): string { const s = string(value); return s.includes("\0") ? invalid() : s; }
export function registeredStatus(value: unknown): RegisteredStatus {
  return value === "NORMAL" || value === "FAULT" || value === "OFFLINE" || value === "MAINTENANCE" ? value : invalid();
}
export function decodeMachine(value: unknown): MachineRecord {
  const d = record(value);
  return { id: id(d.id), name: text(d.name), serial_number: text(d.serial_number), block: text(d.block), corridor: text(d.corridor),
    description: nullable(d.description, text), status: registeredStatus(d.status), created_at: timestamp(d.created_at), updated_at: timestamp(d.updated_at) };
}
export function decodeDevice(value: unknown): DeviceRecord {
  const d = record(value);
  return { id: id(d.id), machine_id: id(d.machine_id), device_uid: text(d.device_uid), device_name: text(d.device_name),
    firmware_version: nullable(d.firmware_version, text), is_active: bool(d.is_active), last_seen_at: nullable(d.last_seen_at, timestamp),
    created_at: timestamp(d.created_at), updated_at: timestamp(d.updated_at) };
}
export function arrayOf<T extends { id: number }>(value: unknown, decode: (value: unknown) => T): T[] {
  if (!Array.isArray(value)) return invalid();
  const rows = value.map(decode);
  if (new Set(rows.map(row => row.id)).size !== rows.length) return invalid();
  return rows;
}
export const decodeMachineList = (value: unknown) => arrayOf(value, decodeMachine);
export const decodeDeviceList = (value: unknown) => arrayOf(value, decodeDevice);
function availability(value: unknown): DeviceState["availability"] {
  return value === "ONLINE" || value === "OFFLINE" || value === "UNKNOWN" ? value : invalid();
}
export function decodeOperational(value: unknown): Operational | null {
  const page = decodeMachines(value), raw = record(value);
  if (page.items.length === 0) return null;
  if (page.items.length !== 1 || !Array.isArray(raw.items)) return invalid();
  const d = record(raw.items[0]);
  if (!Array.isArray(d.device_evidence)) return invalid();
  return { ...page.items[0], availability: availability(d.availability), device_evidence: d.device_evidence.map(value => {
    const evidence = record(value);
    return { device_id: id(evidence.device_id), availability: availability(evidence.availability), last_seen_at: nullable(evidence.last_seen_at, timestamp) };
  }) };
}
/** Omitted fields stay untouched, including null versus empty string. */
export function changedFields<T extends object>(before: T, after: T): Partial<T> {
  return Object.fromEntries(Object.entries(after).filter(([key, value]) => before[key as keyof T] !== value)) as Partial<T>;
}
export function validateTextFields(value: object): void {
  if (Object.values(value).some(value => typeof value === "string" && value.includes("\0"))) throw new Error("Os textos não podem conter o caractere NUL.");
}
