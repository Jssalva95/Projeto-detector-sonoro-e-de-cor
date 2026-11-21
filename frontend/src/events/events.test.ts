import { expect, test, vi } from 'vitest';
import { ApiError } from '../api/errors';
import { createApiClient } from '../api/client';
import { SessionController } from '../auth/session';
import { decodeEventDetail, eventsApi, type EventsApi } from './api';
import { canAcknowledge, EventReview } from './review';

const time = '2026-11-21T12:00:00Z';
const event = decodeEventDetail({ id: 1, uuid: '00000000-0000-0000-0000-000000000001', machine_id: 2, device_id: 3,
  started_at: time, ended_at: null, created_at: time, event_type: 'FAULT_CONFIRMED', severity: 'CRITICAL',
  message: '<script>isolated</script>', color: null, sound_detected: false, sound_amplitude: -12, sound_duration_ms: 0,
  acknowledged: false, acknowledged_by: null, acknowledged_at: null });
const acknowledged = { ...event, acknowledged: true, acknowledged_by: 9, acknowledged_at: time };
function fixture() {
  const api = { detail: vi.fn<EventsApi['detail']>().mockResolvedValue(event), acknowledge: vi.fn<EventsApi['acknowledge']>().mockResolvedValue(acknowledged) };
  return { api, review: new EventReview(api, 1) };
}
test.each(['ADMIN', 'OPERATOR', 'VIEWER', undefined])('recognition permission for %s', async role => {
  const { api, review } = fixture(); await review.refresh(); await review.acknowledge(role);
  expect(api.acknowledge).toHaveBeenCalledTimes(canAcknowledge(role) ? 1 : 0);
});
test('details preserve raw amplitude, null, false, zero and escaped text data', () => {
  expect(event.sound_amplitude).toBe(-12); expect(event.sound_duration_ms).toBe(0);
  expect(event.color).toBeNull(); expect(event.sound_detected).toBe(false);
  expect(decodeEventDetail({ ...event, sound_amplitude: 1023 }).sound_amplitude).toBe(1023);
});
test.each([{ uuid: 'bad' }, { sound_amplitude: Infinity }, { sound_duration_ms: -1 }, { sound_detected: 'false' },
  { color: 'GREEN' }, { created_at: 'bad' }, { acknowledged: true }, { id: Number.MAX_SAFE_INTEGER + 1 }])('rejects invalid detail %j', patch => {
  expect(() => decodeEventDetail({ ...event, ...patch })).toThrow();
});
test('server reply preserves first acknowledger, never infers recovery or end time', async () => {
  const { review } = fixture(); await review.refresh(); expect(await review.acknowledge('OPERATOR')).toBe(true);
  expect(review.getSnapshot()).toMatchObject({ status: 'ready', event: acknowledged, confirmed: true, busy: false });
  expect(acknowledged.ended_at).toBeNull();
});
test('double click and refresh during write cannot duplicate or overwrite the operation', async () => {
  const { review, api } = fixture(); await review.refresh();
  let release!: (value: typeof acknowledged) => void;
  api.acknowledge.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  const pending = review.acknowledge('ADMIN');
  await review.acknowledge('ADMIN'); await review.refresh();
  expect(api.acknowledge).toHaveBeenCalledTimes(1); expect(api.detail).toHaveBeenCalledTimes(1);
  release(acknowledged); await pending; await review.acknowledge('ADMIN');
  expect(api.acknowledge).toHaveBeenCalledTimes(1);
});
test.each([new ApiError('network','private'), new ApiError('invalid_response','private'), new ApiError('http','Unavailable',503)])('uncertain write requires successful GET before retry: %s', async error => {
  const { review, api } = fixture(); await review.refresh(); api.acknowledge.mockRejectedValueOnce(error);
  await review.acknowledge('ADMIN'); await review.acknowledge('ADMIN');
  expect(api.acknowledge).toHaveBeenCalledTimes(1);
  expect(review.getSnapshot()).toMatchObject({ failure: { uncertain: true } });
  api.detail.mockRejectedValueOnce(new ApiError('network','Unavailable')); await review.refresh();
  await review.acknowledge('ADMIN'); expect(api.acknowledge).toHaveBeenCalledTimes(1);
  await review.refresh(); await review.acknowledge('ADMIN'); expect(api.acknowledge).toHaveBeenCalledTimes(2);
});
test('GET reconciliation can discover a committed recognition without another POST', async () => {
  const { review, api } = fixture(); await review.refresh(); api.acknowledge.mockRejectedValueOnce(new ApiError('network','Unavailable'));
  await review.acknowledge('ADMIN'); api.detail.mockResolvedValue(acknowledged); await review.refresh(); await review.acknowledge('ADMIN');
  expect(api.acknowledge).toHaveBeenCalledTimes(1); expect(review.getSnapshot()).toMatchObject({ event: acknowledged });
});
test.each([403,404,409,422])('explicit HTTP %s is displayed without automatic resend', async status => {
  const { review, api } = fixture(); await review.refresh(); api.acknowledge.mockRejectedValueOnce(new ApiError('http','Denied',status));
  await review.acknowledge('ADMIN'); expect(api.acknowledge).toHaveBeenCalledTimes(1);
  expect(review.getSnapshot()).toMatchObject({ failure: { uncertain: false }, busy: false, confirmed: false });
});
test('closing selection while a write runs cannot publish success or refresh another page', async () => {
  const { review, api } = fixture(); await review.refresh();
  let release!: (value: typeof acknowledged) => void;
  api.acknowledge.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  const pending = review.acknowledge('ADMIN'); review.cancel(); const snapshot = review.getSnapshot();
  release(acknowledged); expect(await pending).toBe(false); expect(review.getSnapshot()).toBe(snapshot);
});
test('stale GET cannot replace a newer result', async () => {
  const { review, api } = fixture(); let release!: (value: typeof event) => void;
  api.detail.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  const pending = review.refresh(); api.detail.mockResolvedValue(acknowledged); await review.refresh(); release(event); await pending;
  expect(review.getSnapshot()).toMatchObject({ event: acknowledged });
});
function transport() {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(acknowledged), { headers: { 'Content-Type': 'application/json' } }));
  const session = new SessionController({ restore: async () => ({ access_token: 'isolated-test', token_type: 'bearer', expires_in: 60,
    user: { id: 2, name: 'Fixture', email: 'fixture@example.invalid', role: 'OPERATOR', is_active: true } }),
    login: async () => { throw new Error(); }, logout: async () => {} }, createApiClient('https://api.example.invalid', fetcher),
    { now: Date.now, exclusive: work => work(), logoutPending: () => false, setLogoutPending: () => {}, notify: () => {} });
  return { fetcher, api: eventsApi(session) };
}
test('acknowledge sends one POST with no body, user fields or content-type', async () => {
  const { fetcher, api } = transport(); await api.acknowledge(1);
  expect(String(fetcher.mock.calls[0][0])).toBe('https://api.example.invalid/api/v1/events/1/acknowledge');
  const options = fetcher.mock.calls[0][1]!;
  expect(options.method).toBe('POST'); expect(options.body).toBeUndefined();
  expect(new Headers(options.headers).has('Content-Type')).toBe(false);
});
test.each([401,403,503])('POST HTTP %s is never automatically retried by the session', async status => {
  const { fetcher, api } = transport(); fetcher.mockResolvedValue(new Response('{}', { status }));
  await expect(api.acknowledge(1)).rejects.toMatchObject({ status }); expect(fetcher).toHaveBeenCalledTimes(1);
});
test.each([event, { ...acknowledged, id: 2 }])('wrong or unconfirmed response is uncertain', async value => {
  const { fetcher, api } = transport(); fetcher.mockResolvedValue(new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } }));
  await expect(api.acknowledge(1)).rejects.toMatchObject({ kind: 'invalid_response' });
});
