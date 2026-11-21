import type { SessionController } from '../auth/session';
import { count, record, timestamp } from '../dashboard/contracts';
import { bool, invalid, nullable } from '../equipment/contracts';
import { colors, decodeEvent, enumValue, type EventRecord } from '../history/contracts';

export interface EventDetail extends EventRecord {
  uuid: string; created_at: string; color: typeof colors[number] | null;
  sound_detected: boolean | null; sound_amplitude: number | null; sound_duration_ms: number | null;
}
export function decodeEventDetail(value: unknown): EventDetail {
  const d = record(value);
  if (typeof d.uuid !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d.uuid)) return invalid();
  return { ...decodeEvent(value), uuid: d.uuid, created_at: timestamp(d.created_at),
    color: nullable(d.color, v => enumValue(v, colors)), sound_detected: nullable(d.sound_detected, bool),
    sound_amplitude: nullable(d.sound_amplitude, v => typeof v === 'number' && Number.isFinite(v) ? v : invalid()),
    sound_duration_ms: nullable(d.sound_duration_ms, count) };
}
export function eventsApi(session: SessionController) {
  const decodeFor = (id: number, acknowledged = false) => (value: unknown) => {
    const event = decodeEventDetail(value);
    if (event.id !== id || (acknowledged && !event.acknowledged)) return invalid();
    return event;
  };
  return {
    detail: (id: number, signal: AbortSignal) => session.request(`/api/v1/events/${id}`, decodeFor(id), { signal }),
    acknowledge: (id: number) => session.request(`/api/v1/events/${id}/acknowledge`, decodeFor(id, true), { method: 'POST' }),
  };
}
export type EventsApi = ReturnType<typeof eventsApi>;
