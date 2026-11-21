import { record, timestamp } from '../dashboard/contracts';
import { id, invalid } from '../equipment/contracts';
import { enumValue, severities } from '../history/contracts';

const types = ['FAULT_CONFIRMED', 'FAULT_RECOVERED', 'DEVICE_OFFLINE', 'DEVICE_ONLINE'] as const;
export interface EventNotice {
  type: typeof types[number]; event_id: number; uuid: string; machine_id: number; timestamp: string;
  severity: typeof severities[number];
}
export type SocketMessage = { type: 'authenticated'; expires_at: string } | EventNotice;
export function decodeSocketMessage(raw: unknown): SocketMessage {
  if (typeof raw !== 'string') return invalid();
  const d = record(JSON.parse(raw));
  if (d.type === 'authenticated') {
    if (Object.keys(d).length !== 2) return invalid();
    return { type: 'authenticated', expires_at: timestamp(d.expires_at) };
  }
  if (Object.keys(d).length !== 6 || typeof d.uuid !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d.uuid)) return invalid();
  return { type: enumValue(d.type, types), event_id: id(d.event_id), uuid: d.uuid,
    machine_id: id(d.machine_id), timestamp: timestamp(d.timestamp), severity: enumValue(d.severity, severities) };
}
