import type { SessionController } from "../auth/session";
import { decodeMachines, decodePeriod, decodeSummary, type Bucket, type Status } from "./contracts";

export interface PeriodQuery { start_date: string; end_date: string; bucket: Bucket }
export interface MachineQuery { status: Status | ""; offset: number }
export function dashboardApi(session: SessionController) {
  return {
    summary: (signal: AbortSignal) => session.request("/api/v1/dashboard/summary", decodeSummary, { signal }),
    period: (query: PeriodQuery, signal: AbortSignal) => session.request("/api/v1/dashboard/events-by-period", decodePeriod,
      { signal, query: { ...query } }),
    machines: (query: MachineQuery, signal: AbortSignal) => session.request("/api/v1/dashboard/machine-status", decodeMachines,
      { signal, query: { status: query.status || undefined, offset: query.offset } }),
  };
}

/** datetime-local controls are explicitly labelled UTC, never interpreted in the host timezone. */
export function periodQuery(start: string, end: string, bucket: Bucket): PeriodQuery {
  const parse = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error("Informe início e fim válidos em UTC.");
    const date = new Date(value + ":00Z");
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 16) !== value) throw new Error("Informe datas válidas em UTC.");
    return date;
  };
  const from = parse(start), to = parse(end);
  if (from >= to) throw new Error("O início deve ser anterior ao fim.");
  const step = bucket === "hour" ? 3_600_000 : 86_400_000;
  const buckets = Math.ceil(to.getTime() / step) - Math.floor(from.getTime() / step);
  if (buckets > 200) throw new Error("O período ultrapassa 200 intervalos. Reduza o período ou selecione dias.");
  return { start_date: from.toISOString(), end_date: to.toISOString(), bucket };
}
export function initialPeriod(now = new Date()): PeriodQuery {
  const end = now.toISOString().slice(0, 16);
  const start = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 16);
  return periodQuery(start, end, "hour");
}
