import type { SessionController } from "../auth/session";
import { decodeEvents, decodeReadings } from "./contracts";
export interface HistoryQuery { machine_id?: number; start_date?: string; end_date?: string; limit?: number; offset?: number;
  event_type?: string; severity?: string; acknowledged?: boolean; color?: string; sound_detected?: boolean }
export function historyApi(session: SessionController) {
  return {
    events: (q: HistoryQuery, signal: AbortSignal) => session.request('/api/v1/events', decodeEvents, { signal, query: {
      machine_id: q.machine_id, start_date: q.start_date, end_date: q.end_date, limit: q.limit, offset: q.offset,
      event_type: q.event_type || undefined, severity: q.severity || undefined, acknowledged: q.acknowledged,
    } }),
    readings: (q: HistoryQuery, signal: AbortSignal) => session.request('/api/v1/readings', decodeReadings, { signal, query: {
      machine_id: q.machine_id, start_date: q.start_date, end_date: q.end_date, limit: q.limit, offset: q.offset,
      color: q.color || undefined, sound_detected: q.sound_detected,
    } }),
  };
}
export function localTime(value: string | null): string {
  return value === null ? 'Não informado' : new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'medium' }).format(new Date(value));
}
export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
/** History has inclusive boundaries and no dashboard 200-bucket limit. */
export function historyPeriod(start: string, end: string) {
  const parse = (v: string) => {
    const date = new Date(v + ':00Z');
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,16) !== v) throw new Error('Informe datas válidas em UTC.');
    return date;
  };
  const a = parse(start), b = parse(end);
  if (a > b) throw new Error('O início não pode ser posterior ao fim.');
  return { start_date: a.toISOString(), end_date: b.toISOString() };
}
