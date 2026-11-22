import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SessionState } from '../auth/session';
import { readSocketConfig } from '../config';
import { EventsConnection, type EventSocket } from './connection';
import { decodeSocketMessage } from './protocol';
import { LiveUpdates } from './updates';

const config = { connectTimeoutMs: 15000, reconnectDelayMs: 5000, maxReconnectAttempts: 5 };
const publicEnv = { VITE_WS_CONNECT_TIMEOUT_SECONDS: '15', VITE_WS_RECONNECT_DELAY_SECONDS: '5', VITE_WS_MAX_RECONNECT_ATTEMPTS: '5' };
const url = 'wss://api.example.invalid/api/v1/ws/events';
const user = { id: 1, name: 'Fixture', email: 'fixture@example.invalid', role: 'VIEWER' as const, is_active: true };
const notice = { type: 'FAULT_CONFIRMED', event_id: 1, machine_id: 2, uuid: '00000000-0000-0000-0000-000000000001', timestamp: '2026-11-21T12:00:00Z', severity: 'CRITICAL' };
class Socket implements EventSocket {
  readyState = 0;
  onopen: EventSocket['onopen'] = null; onclose: EventSocket['onclose'] = null;
  onmessage: EventSocket['onmessage'] = null; onerror: EventSocket['onerror'] = null;
  send = vi.fn(); close = vi.fn(() => { this.readyState = 3; });
  open() { this.readyState = 1; this.onopen?.call(this as unknown as WebSocket, new Event('open')); }
  message(data: unknown) { this.onmessage?.call(this as unknown as WebSocket, { data } as MessageEvent); }
  confirm() { this.message(JSON.stringify({ type: 'authenticated', expires_at: new Date(Date.now() + 60000).toISOString() })); }
  disconnect(code: number) { this.readyState = 3; this.onclose?.call(this as unknown as WebSocket, { code } as CloseEvent); }
}
function fixture(authenticated = true, updates?: LiveUpdates) {
  let state: SessionState = authenticated ? { status: 'authenticated', user } : { status: 'anonymous', user: null };
  const listeners = new Set<() => void>();
  const session = { getSnapshot: () => state, subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    restore: vi.fn(async () => {}), authenticateSocket: vi.fn(async (socket: Pick<WebSocket, 'send'>, signal: AbortSignal) => {
      if (!signal.aborted) socket.send('isolated authentication');
    }) };
  const sockets: Socket[] = []; const create = vi.fn((_url: string) => { const socket = new Socket(); sockets.push(socket); return socket; });
  const connection = new EventsConnection(session, url, config, create, updates);
  const change = (next: SessionState) => { state = next; listeners.forEach(fn => fn()); };
  return { session, sockets, connection, create, change };
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-21T12:00:00Z')); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

test('requires explicit public timing parameters without defaults', () => {
  expect(readSocketConfig(publicEnv)).toEqual(config);
  for (const key of Object.keys(publicEnv)) {
    for (const value of [undefined, '', '0', '-1', 'NaN', 'Infinity', '1e3', ' 15', '2147483648']) {
      expect(() => readSocketConfig({ ...publicEnv, [key]: value })).toThrow(key);
    }
  }
  expect(() => readSocketConfig({ ...publicEnv, VITE_WS_MAX_RECONNECT_ATTEMPTS: '1.5' })).toThrow();
});
test('one socket per tab and no socket before login, repeated start or same-session publication', () => {
  const f = fixture(false); f.connection.start(); expect(f.create).not.toHaveBeenCalled();
  f.change({ status: 'authenticated', user }); f.connection.start(); f.change({ status: 'authenticated', user: { ...user } });
  expect(f.create).toHaveBeenCalledTimes(1); expect(f.create).toHaveBeenCalledWith(url);
});
test('waits for authenticated reply, receives allowed notifications without changing REST data or state', async () => {
  const f = fixture(); f.connection.start(); const socket = f.sockets[0];
  expect(f.connection.getSnapshot().status).toBe('connecting'); socket.open(); await Promise.resolve();
  expect(f.connection.getSnapshot().status).toBe('authenticating'); expect(socket.send).toHaveBeenCalledTimes(1);
  socket.confirm(); expect(f.connection.getSnapshot().status).toBe('authenticated');
  const state = f.connection.getSnapshot(); socket.message(JSON.stringify(notice)); expect(f.connection.getSnapshot()).toBe(state);
});

test('authenticated transport drives REST updates and logout clears queued notices and fault state', async () => {
  const updates = new LiveUpdates(1000), f = fixture(true, updates);
  const refresh = vi.fn(async () => {});
  updates.register({ refresh, status: () => 'ready', subscribe: () => () => {} }, {});
  f.connection.start(); f.sockets[0].open(); await Promise.resolve();
  expect(refresh).not.toHaveBeenCalled(); f.sockets[0].confirm(); await vi.advanceTimersByTimeAsync(0);
  expect(refresh).toHaveBeenCalledTimes(1);
  f.sockets[0].message(JSON.stringify(notice)); await vi.advanceTimersByTimeAsync(1000);
  expect(refresh).toHaveBeenCalledTimes(2); expect(updates.getSnapshot().fault).toEqual(notice);
  f.sockets[0].message(JSON.stringify({ ...notice, uuid: '00000000-0000-0000-0000-000000000002' }));
  f.change({ status: 'anonymous', user: null }); await vi.advanceTimersByTimeAsync(1000);
  expect(refresh).toHaveBeenCalledTimes(2); expect(updates.getSnapshot()).toEqual({status:'offline',fault:null});
  expect(vi.getTimerCount()).toBe(0);
});
test.each([false, true])('logout tears down socket/timers before or after authentication: %s', async confirmed => {
  const f = fixture(); f.connection.start(); f.sockets[0].open(); if (confirmed) f.sockets[0].confirm();
  f.change({ status: 'logging-out', user: null }); await vi.advanceTimersByTimeAsync(120000);
  expect(f.sockets[0].close).toHaveBeenCalled(); expect(f.create).toHaveBeenCalledTimes(1);
  expect(f.connection.getSnapshot().status).toBe('idle'); expect(vi.getTimerCount()).toBe(0);
});
test('cleanup/restart and current role or identity change close the old connection', () => {
  const f = fixture(); f.connection.start(); f.connection.stop(); f.connection.start();
  f.change({ status: 'authenticated', user: { ...user, role: 'OPERATOR' } });
  expect(f.sockets).toHaveLength(3); expect(f.sockets.slice(0,2).every(s => s.readyState === 3)).toBe(true);
});
test.each([4403,1002,1003,1007,1008,1009])('close %s stops automatic reconnect', async code => {
  const f = fixture(); f.connection.start(); f.sockets[0].disconnect(code);
  await vi.advanceTimersByTimeAsync(60000); expect(f.create).toHaveBeenCalledTimes(1);
  expect(f.connection.getSnapshot().status).toBe('error');
});
test.each([1000,1001,1006,1011,1013,4408])('close %s reconnects after configured delay', async code => {
  const f = fixture(); f.connection.start(); f.sockets[0].disconnect(code);
  await vi.advanceTimersByTimeAsync(4999); expect(f.create).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1); expect(f.create).toHaveBeenCalledTimes(2);
});
test('4401 revalidates the REST session before opening another socket', async () => {
  const f = fixture(); f.connection.start(); f.sockets[0].open(); f.sockets[0].confirm();
  let release!: () => void; f.session.restore.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  f.sockets[0].disconnect(4401); await vi.advanceTimersByTimeAsync(5000);
  expect(f.session.restore).toHaveBeenCalledTimes(1); expect(f.create).toHaveBeenCalledTimes(1);
  expect(f.connection.getSnapshot().status).toBe('verifying-session');
  release(); await Promise.resolve(); expect(f.create).toHaveBeenCalledTimes(2);
});
test('expired/inactive REST session cannot reconnect', async () => {
  const f = fixture(); f.connection.start();
  f.session.restore.mockImplementation(async () => { f.change({ status: 'anonymous', user: null }); });
  f.sockets[0].disconnect(4401); await vi.advanceTimersByTimeAsync(60000);
  expect(f.create).toHaveBeenCalledTimes(1); expect(f.connection.getSnapshot().status).toBe('idle');
});
test('server supplied expiry bounds an idle authenticated connection', async () => {
  const f = fixture(); f.connection.start(); f.sockets[0].open(); f.sockets[0].confirm();
  await vi.advanceTimersByTimeAsync(60000); expect(f.connection.getSnapshot().status).toBe('interrupted');
  await vi.advanceTimersByTimeAsync(5000); expect(f.session.restore).toHaveBeenCalledTimes(1); expect(f.create).toHaveBeenCalledTimes(2);
});
test('persistent failure exhausts five retries even when each handshake succeeds', async () => {
  const f = fixture(); f.connection.start();
  for (let i=0; i<6; i++) { f.sockets[i].open(); f.sockets[i].confirm(); f.sockets[i].disconnect(1013); await vi.advanceTimersByTimeAsync(5000); }
  expect(f.sockets).toHaveLength(6); expect(f.connection.getSnapshot()).toMatchObject({status:'error', attempts:5});
  f.connection.retry(); await Promise.resolve(); expect(f.sockets).toHaveLength(7); expect(f.session.restore).toHaveBeenCalledTimes(1);
});
test('opening/authentication timeout closes the stale socket and ignores its late callback', async () => {
  const f = fixture(); f.connection.start(); const oldOpen = f.sockets[0].onopen;
  await vi.advanceTimersByTimeAsync(15000); expect(f.connection.getSnapshot().status).toBe('interrupted');
  oldOpen?.call(f.sockets[0] as unknown as WebSocket,new Event('open')); expect(f.session.authenticateSocket).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(5000); expect(f.sockets).toHaveLength(2);
});
test('late REST verification after logout cannot open a socket', async () => {
  const f = fixture(); f.connection.start(); let release!: () => void;
  f.session.restore.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  f.sockets[0].disconnect(4401); await vi.advanceTimersByTimeAsync(5000);
  f.change({ status: 'anonymous', user: null }); release(); await Promise.resolve();
  expect(f.sockets).toHaveLength(1); expect(vi.getTimerCount()).toBe(0);
});
test.each(['not json', '[]', JSON.stringify(notice), JSON.stringify({type:'authenticated', expires_at:'bad'})])('invalid initial frame stops retry safely: %s', raw => {
  const f = fixture(); f.connection.start(); f.sockets[0].open(); f.sockets[0].message(raw);
  expect(f.connection.getSnapshot().status).toBe('error'); expect(vi.getTimerCount()).toBe(0);
});
test('duplicate authentication or invalid notification is a protocol error', () => {
  const f = fixture(); f.connection.start(); f.sockets[0].open(); f.sockets[0].confirm(); f.sockets[0].confirm();
  expect(f.connection.getSnapshot().status).toBe('error');
});
test.each([{...notice,event_id:Number.MAX_SAFE_INTEGER+1}, {...notice,type:'COLOR_RED'}, {...notice,uuid:'bad'}, {...notice,severity:'critical'},
  {...notice,timestamp:'bad'}, {...notice,extra:true}, new Blob(['binary'])])('rejects malformed notification %j', value => {
  expect(() => decodeSocketMessage(value instanceof Blob ? value : JSON.stringify(value))).toThrow();
});
test.each(['FAULT_CONFIRMED','FAULT_RECOVERED','DEVICE_OFFLINE','DEVICE_ONLINE'])('accepts notification type %s', type => {
  expect(decodeSocketMessage(JSON.stringify({...notice,type}))).toEqual({...notice,type});
});

test('transport error followed by late close schedules only one retry', async () => {
  const f = fixture(); f.connection.start(); const socket = f.sockets[0], lateClose = socket.onclose;
  socket.onerror?.call(socket as unknown as WebSocket,new Event('error'));
  lateClose?.call(socket as unknown as WebSocket,{code:1011} as CloseEvent);
  expect(vi.getTimerCount()).toBe(1); await vi.advanceTimersByTimeAsync(5000);
  expect(f.sockets).toHaveLength(2);
});
test('credential send failure is sanitized and revalidates before retry', async () => {
  const f = fixture(); f.session.authenticateSocket.mockRejectedValueOnce(new Error('private fixture'));
  f.connection.start(); f.sockets[0].open(); await Promise.resolve();
  expect(f.connection.getSnapshot().status).toBe('interrupted'); expect(JSON.stringify(f.connection.getSnapshot())).not.toContain('private fixture');
  expect(f.sockets[0].close).toHaveBeenCalled(); await vi.advanceTimersByTimeAsync(5000);
  expect(f.session.restore).toHaveBeenCalledTimes(1);
});
test('REST verification that never settles has a bounded connection deadline', async () => {
  const f = fixture(); f.connection.start(); f.session.restore.mockReturnValue(new Promise(() => {}));
  f.sockets[0].disconnect(4401); await vi.advanceTimersByTimeAsync(5000);
  expect(f.connection.getSnapshot().status).toBe('verifying-session');
  await vi.advanceTimersByTimeAsync(15000); expect(f.connection.getSnapshot().status).toBe('interrupted');
  f.connection.stop(); expect(vi.getTimerCount()).toBe(0);
});
test('socket construction failure stays within the retry budget', async () => {
  const f = fixture(); f.create.mockImplementation(() => { throw new Error('private constructor detail'); });
  f.connection.start(); await vi.advanceTimersByTimeAsync(30000);
  expect(f.create).toHaveBeenCalledTimes(6); expect(f.connection.getSnapshot().status).toBe('error');
  expect(JSON.stringify(f.connection.getSnapshot())).not.toContain('private');
});
