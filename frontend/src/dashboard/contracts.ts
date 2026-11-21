import { isRecord } from "../api/errors";

export const statuses = ["NORMAL", "FAULT", "OFFLINE", "MAINTENANCE", "UNKNOWN"] as const;
export type Status = typeof statuses[number];
export type Bucket = "hour" | "day";
export interface Summary {
  as_of: string; total_machines: number; normal: number; fault: number;
  offline: number; maintenance: number; unknown: number; critical_events_24h: number;
}
export interface PeriodItem { start: string; end: string; count: number }
export interface Period { as_of: string; start_date: string; end_date: string; bucket: Bucket; items: PeriodItem[] }
export const reasons = {
  REGISTERED_MAINTENANCE: "Manutenção informada no cadastro",
  ACTIVE_FAULT: "Falha ativa registrada",
  ALL_ACTIVE_DEVICES_OFFLINE: "Todos os dispositivos ativos estão offline",
  RECOVERED_AND_ONLINE: "Recuperação registrada e dispositivo online",
  INSUFFICIENT_EVIDENCE: "Evidências insuficientes para determinar o estado",
} as const;
// Only fields consumed by this view; evidence remains available in the API.
export interface Machine {
  machine_id: number; name: string; serial_number: string; block: string; corridor: string;
  operational_status: Exclude<Status, "UNKNOWN"> | null; reason: keyof typeof reasons;
}
export interface MachinePage { as_of: string; total: number; limit: number; offset: number; items: Machine[] }

function invalid(): never { throw new Error("Invalid response"); }
export function record(value: unknown): Record<string, unknown> { return isRecord(value) ? value : invalid(); }
export function string(value: unknown): string { return typeof value === "string" ? value : invalid(); }
export function count(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid();
}
export function timestamp(value: unknown): string {
  const text = string(value);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00:00)$/.test(text)
    || !Number.isFinite(Date.parse(text)) || new Date(text).toISOString().slice(0, 19) !== text.slice(0, 19)) return invalid();
  return text;
}
export function decodeSummary(value: unknown): Summary {
  const d = record(value);
  const result = { as_of: timestamp(d.as_of), total_machines: count(d.total_machines), normal: count(d.normal),
    fault: count(d.fault), offline: count(d.offline), maintenance: count(d.maintenance), unknown: count(d.unknown),
    critical_events_24h: count(d.critical_events_24h) };
  if (result.normal + result.fault + result.offline + result.maintenance + result.unknown !== result.total_machines) invalid();
  return result;
}
export function decodePeriod(value: unknown): Period {
  const d = record(value);
  if (d.bucket !== "hour" && d.bucket !== "day") return invalid();
  const start = timestamp(d.start_date), end = timestamp(d.end_date);
  if (Date.parse(start) >= Date.parse(end) || !Array.isArray(d.items) || !d.items.length || d.items.length > 200) return invalid();
  let previous = Date.parse(start);
  const items = d.items.map(value => {
    const item = record(value);
    const result = { start: timestamp(item.start), end: timestamp(item.end), count: count(item.count) };
    if (Date.parse(result.start) !== previous || Date.parse(result.end) <= previous || Date.parse(result.end) > Date.parse(end)) invalid();
    previous = Date.parse(result.end);
    return result;
  });
  if (previous !== Date.parse(end)) invalid();
  return { as_of: timestamp(d.as_of), start_date: start, end_date: end, bucket: d.bucket, items };
}
export function decodeMachines(value: unknown): MachinePage {
  const d = record(value);
  const total = count(d.total), limit = count(d.limit), offset = count(d.offset);
  if (limit < 1 || limit > 200 || !Array.isArray(d.items) || d.items.length > limit
    || d.items.length > Math.max(0, total - offset)) return invalid();
  let previousId = 0;
  const items = d.items.map((value): Machine => {
    const m = record(value), id = count(m.machine_id);
    if (id <= previousId) return invalid();
    previousId = id;
    const status = m.operational_status;
    if (status !== null && status !== "NORMAL" && status !== "FAULT" && status !== "OFFLINE" && status !== "MAINTENANCE") return invalid();
    if (typeof m.reason !== "string" || !Object.hasOwn(reasons, m.reason)) return invalid();
    return { machine_id: id, name: string(m.name), serial_number: string(m.serial_number), block: string(m.block),
      corridor: string(m.corridor), operational_status: status, reason: m.reason as keyof typeof reasons };
  });
  return { as_of: timestamp(d.as_of), total, limit, offset, items };
}
