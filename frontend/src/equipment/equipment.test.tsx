import { expect, test, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createApiClient } from '../api/client';
import { ApiError } from '../api/errors';
import { SessionController } from '../auth/session';
import { AuthProvider } from '../auth/context';
import { changedFields, decodeDevice, decodeMachine, decodeOperational, routeId, validateTextFields } from './contracts';
import { equipmentApi } from './api';
import { mutationError } from './mutation';
import { MachinesPage, latestHeartbeat } from './Pages';
import { MachineForm } from './forms';
import { decodeReading, decodeEvent } from '../history/contracts';
import { historyApi, historyPeriod } from '../history/api';

const time = '2026-11-20T12:00:00Z';
const machine = { id: 1, name: 'Fixture', serial_number: 'FIXTURE', block: 'A', corridor: 'B', description: null, status: 'NORMAL', created_at: time, updated_at: time };
const device = { id: 2, machine_id: 1, device_uid: 'FIXTURE-D', device_name: 'Device', firmware_version: null, is_active: false, created_at: time, updated_at: time, last_seen_at: null };
const reading = { id: 3, machine_id: 1, device_id: 2, timestamp: time, color: 'UNKNOWN', red_value: 1000, green_value: 2, blue_value: 3, color_confidence: 0,
  sound_detected: false, sound_amplitude: -12.3, sound_duration_ms: 0, sound_trigger: null };
const event = { id: 4, machine_id: 1, device_id: 2, started_at: time, ended_at: null, event_type: 'FAULT_CONFIRMED', severity: 'CRITICAL', message: '<script>fixture</script>', acknowledged: false, acknowledged_by: null, acknowledged_at: null };
function fixture(role: 'ADMIN' | 'OPERATOR' | 'VIEWER' = 'ADMIN') {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, options) => {
    if (options?.method === 'DELETE') return new Response(null, { status: 204 });
    const path = new URL(String(url)).pathname;
    const value = path.includes('readings') ? [reading] : path.includes('events') ? [event] : path.includes('devices') ? device : machine;
    return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
  });
  const session = new SessionController({ restore: async () => ({ access_token: 'isolated-test-access', token_type: 'bearer', expires_in: 60,
    user: { id: 1, name: 'Fixture', email: 'fixture@example.invalid', role, is_active: true } }), login: async () => { throw new Error(); }, logout: async () => {} },
    createApiClient('https://api.example.invalid', fetcher), { now: Date.now, exclusive: work => work(), logoutPending: () => false, setLogoutPending: () => {}, notify: () => {} });
  return { session, fetcher, api: equipmentApi(session) };
}
test.each(['0','-1','1.5','1e3','9007199254740992','../1','',undefined])('rejects invalid internal route ID %s', value => {
  expect(routeId(value)).toBeNull();
});
test('internal IDs remain numbers and are not UID/serial identifiers', () => {
  expect(routeId('123')).toBe(123);
  expect(decodeMachine(machine).id).toBe(1);
  expect(decodeDevice(device).is_active).toBe(false);
  expect(() => decodeDevice({ ...device, machine_id: Number.MAX_SAFE_INTEGER + 1 })).toThrow();
});
test('PATCH contains only edited fields and preserves null versus empty', () => {
  const before = { name: 'Fixture', description: null as string | null, status: 'NORMAL' };
  expect(changedFields(before, { ...before, name: 'New' })).toEqual({ name: 'New' });
  expect(changedFields(before, { ...before, description: '' })).toEqual({ description: '' });
  expect(changedFields({ ...before, description: '' }, before)).toEqual({ description: null });
  expect(changedFields(before, before)).toEqual({});
});
test('texts preserve whitespace and reject NUL without silently rewriting', () => {
  expect(decodeMachine({ ...machine, name: '  Ação 🎨\n' }).name).toBe('  Ação 🎨\n');
  expect(() => validateTextFields({ name: 'a\0b' })).toThrow();
  expect(() => decodeMachine({ ...machine, description: 'a\0b' })).toThrow();
});
test('heartbeat remains nullable and never implies connectivity', () => {
  const d = decodeDevice(device);
  expect(latestHeartbeat([d], 1)).toBeNull();
  expect(latestHeartbeat([{ ...d, last_seen_at: time }, { ...d, id: 9, machine_id: 2, last_seen_at: '2027-01-01T00:00:00Z' }], 1)).toBe(time);
});
test('operational status and device evidence use server results', () => {
  const value = { as_of: time, total: 1, limit: 50, offset: 0, items: [{ machine_id: 1, name: 'Fixture', serial_number: 'FIXTURE', block: 'A', corridor: 'B', operational_status: null,
    reason: 'INSUFFICIENT_EVIDENCE', availability: 'UNKNOWN', device_evidence: [{ device_id: 2, availability: 'OFFLINE', last_seen_at: time }] }] };
  expect(decodeOperational(value)?.operational_status).toBeNull();
  expect(decodeOperational(value)?.device_evidence[0].availability).toBe('OFFLINE');
});
test('readings keep raw negative amplitude and high RGB without dB/normalization', () => {
  expect(decodeReading(reading).sound_amplitude).toBe(-12.3);
  expect(decodeReading(reading).red_value).toBe(1000);
  expect(() => decodeReading({ ...reading, sound_amplitude: Infinity })).toThrow();
  expect(() => decodeReading({ ...reading, sound_duration_ms: Number.MAX_SAFE_INTEGER + 1 })).toThrow();
});
test('event acknowledgment metadata is validated without inventing user names', () => {
  expect(decodeEvent(event).message).toBe(event.message);
  expect(() => decodeEvent({ ...event, acknowledged: true })).toThrow();
  expect(decodeEvent({ ...event, acknowledged: true, acknowledged_by: 2, acknowledged_at: time }).acknowledged_by).toBe(2);
});
test('history dates are inclusive, accept equal boundaries and have no histogram limit', () => {
  expect(historyPeriod('2026-01-01T00:00','2026-12-31T00:00').end_date).toBe('2026-12-31T00:00:00.000Z');
  expect(historyPeriod('2026-01-01T00:00','2026-01-01T00:00').start_date).toBe('2026-01-01T00:00:00.000Z');
  expect(() => historyPeriod('2026-02-30T00:00','2026-03-01T00:00')).toThrow();
  expect(() => historyPeriod('2026-02-01T00:00','2026-01-01T00:00')).toThrow();
});
test.each(['ADMIN','OPERATOR','VIEWER'] as const)('creation control is available only to ADMIN: %s', async role => {
  const { session } = fixture(role); await session.restore();
  const html = renderToStaticMarkup(<AuthProvider controller={session}><MemoryRouter><MachinesPage /></MemoryRouter></AuthProvider>);
  expect(html.includes('Nova máquina')).toBe(role === 'ADMIN');
});
test('machine form distinguishes administrative status and exposes no internal writable fields', () => {
  const { api } = fixture();
  const html = renderToStaticMarkup(<MachineForm machine={decodeMachine(machine)} api={api} done={() => {}} cancel={() => {}} />);
  expect(html).toContain('Status cadastral');
  expect(html).not.toContain('name="created_at"'); expect(html).not.toContain('name="id"');
});
test('mutations use exact methods and never resend after network failure', async () => {
  const { api, fetcher } = fixture();
  await api.saveMachine(1, { description: null });
  expect(fetcher.mock.calls[0][1]?.method).toBe('PATCH');
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ description: null });
  await api.deleteDevice(2); expect(fetcher.mock.calls[1][1]?.method).toBe('DELETE');
  fetcher.mockRejectedValueOnce(new TypeError('isolated network error'));
  await expect(api.saveDevice(null, { machine_id: 1, device_uid: 'x' })).rejects.toMatchObject({ kind: 'network' });
  expect(fetcher).toHaveBeenCalledTimes(3);
});
test.each([409,403,404,422])('HTTP %s has an explicit non-ambiguous message', code => {
  expect(mutationError(new ApiError('http','Fixture',code)).uncertain).toBe(false);
});
test.each(['network','invalid_response'] as const)('ambiguous write result %s requires reconciliation', kind => {
  expect(mutationError(new ApiError(kind,'Fixture')).uncertain).toBe(true);
});
test('history transports preserve false and never mix unsupported filter parameters', async () => {
  const { session, fetcher } = fixture(); const api = historyApi(session), signal = new AbortController().signal;
  await api.readings({ machine_id: 1, sound_detected: false, acknowledged: false, event_type: 'COLOR_RED', limit: 50, offset: 0 }, signal);
  const readingsUrl = new URL(String(fetcher.mock.calls[0][0]));
  expect(readingsUrl.searchParams.get('sound_detected')).toBe('false');
  expect(readingsUrl.searchParams.has('acknowledged')).toBe(false); expect(readingsUrl.searchParams.has('event_type')).toBe(false);
  await api.events({ machine_id: 1, acknowledged: false, sound_detected: false }, signal);
  const eventsUrl = new URL(String(fetcher.mock.calls[1][0]));
  expect(eventsUrl.searchParams.get('acknowledged')).toBe('false'); expect(eventsUrl.searchParams.has('sound_detected')).toBe(false);
});
