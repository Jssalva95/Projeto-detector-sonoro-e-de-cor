import { count, record, string, timestamp } from "../dashboard/contracts";
import { arrayOf, bool, id, invalid, nullable } from "../equipment/contracts";
export const eventTypes = ['COLOR_RED','ALARM_SOUND','FAULT_CONFIRMED','FAULT_RECOVERED','DEVICE_OFFLINE','DEVICE_ONLINE'] as const;
export const severities = ['INFO','WARNING','CRITICAL'] as const;
export const colors = ['BLUE','RED','UNKNOWN'] as const;
export function enumValue<T extends string>(value: unknown, values: readonly T[]): T {
  return typeof value === 'string' && values.includes(value as T) ? value as T : invalid();
}
function finite(value: unknown): number { return typeof value === 'number' && Number.isFinite(value) ? value : invalid(); }
export interface Reading {
  id: number; machine_id: number; device_id: number; timestamp: string; color: typeof colors[number];
  red_value: number; green_value: number; blue_value: number; color_confidence: number;
  sound_detected: boolean; sound_amplitude: number; sound_duration_ms: number; sound_trigger: boolean | null;
}
export interface EventRecord {
  id: number; machine_id: number; device_id: number; started_at: string; ended_at: string | null;
  event_type: typeof eventTypes[number]; severity: typeof severities[number]; message: string;
  acknowledged: boolean; acknowledged_by: number | null; acknowledged_at: string | null;
}
export function decodeReading(value: unknown): Reading {
  const d = record(value), confidence = finite(d.color_confidence);
  if (confidence < 0 || confidence > 1) return invalid();
  const rgb = (v: unknown) => { const n = count(v); return n <= 2147483647 ? n : invalid(); };
  return { id: id(d.id), machine_id: id(d.machine_id), device_id: id(d.device_id), timestamp: timestamp(d.timestamp), color: enumValue(d.color, colors),
    red_value: rgb(d.red_value), green_value: rgb(d.green_value), blue_value: rgb(d.blue_value), color_confidence: confidence,
    sound_detected: bool(d.sound_detected), sound_amplitude: finite(d.sound_amplitude), sound_duration_ms: count(d.sound_duration_ms), sound_trigger: nullable(d.sound_trigger, bool) };
}
export function decodeEvent(value: unknown): EventRecord {
  const d = record(value);
  const result = { id: id(d.id), machine_id: id(d.machine_id), device_id: id(d.device_id), started_at: timestamp(d.started_at), ended_at: nullable(d.ended_at, timestamp),
    event_type: enumValue(d.event_type, eventTypes), severity: enumValue(d.severity, severities), message: string(d.message),
    acknowledged: bool(d.acknowledged), acknowledged_by: nullable(d.acknowledged_by, id), acknowledged_at: nullable(d.acknowledged_at, timestamp) };
  if (result.ended_at && Date.parse(result.ended_at) < Date.parse(result.started_at)) invalid();
  if (result.acknowledged ? result.acknowledged_by === null || result.acknowledged_at === null : result.acknowledged_by !== null || result.acknowledged_at !== null) invalid();
  return result;
}
export const decodeReadings = (value: unknown) => arrayOf(value, decodeReading);
export const decodeEvents = (value: unknown) => arrayOf(value, decodeEvent);
