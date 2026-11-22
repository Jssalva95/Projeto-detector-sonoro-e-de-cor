import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LiveUpdates, type UpdateTarget } from './updates';
import type { EventNotice } from './protocol';
import { Resource } from '../dashboard/resource';
import { ApiError } from '../api/errors';
import { readRefreshInterval } from '../config';

const notice = (id: number, machine_id = 1, type: EventNotice['type'] = 'FAULT_CONFIRMED'): EventNotice => ({
  type, event_id: id, machine_id, uuid: `00000000-0000-0000-0000-${String(id).padStart(12,'0')}`, timestamp:'2026-11-22T12:00:00Z', severity:'CRITICAL',
});
const settle = async () => { for (let i=0;i<10;i++) await Promise.resolve(); };
function deferred<T>() { let resolve!: (value:T)=>void; const promise = new Promise<T>(r=>{resolve=r;}); return {promise,resolve}; }
function target() {
  let status: ReturnType<UpdateTarget['status']> = 'ready'; const listeners = new Set<()=>void>();
  return { refresh: vi.fn(async()=>{}), status: ()=>status,
    subscribe: (fn:()=>void)=>{listeners.add(fn);return ()=>{listeners.delete(fn);};},
    change: (next: typeof status)=>{status=next;listeners.forEach(fn=>fn());},
  };
}
beforeEach(()=>vi.useFakeTimers());
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers();});

test.each([undefined,'','0','-1','NaN','Infinity','1.5','2147483648',1000])('rejects invalid/missing refresh interval %s', value=>{
  expect(()=>readRefreshInterval({VITE_WS_REFRESH_INTERVAL_MS:value})).toThrow();
});
test('approved interval is explicit and not a default',()=>expect(readRefreshInterval({VITE_WS_REFRESH_INTERVAL_MS:'1000'})).toBe(1000));
test('first authentication and reconnect refresh all mounted queries, not each new registration',async()=>{
  const live=new LiveUpdates(1000), a=target(), b=target(); live.register(a,{});
  expect(a.refresh).not.toHaveBeenCalled(); live.authenticated(); await settle(); expect(a.refresh).toHaveBeenCalledTimes(1);
  live.register(b,{}); expect(b.refresh).not.toHaveBeenCalled(); live.disconnected(); live.authenticated(); await settle();
  expect(a.refresh).toHaveBeenCalledTimes(2); expect(b.refresh).toHaveBeenCalledTimes(1);
});
test('bursts coalesce without resetting the window; duplicates do not issue requests or redisplay dismissal',async()=>{
  const live=new LiveUpdates(1000), a=target(); live.authenticated(); live.register(a,{});
  live.receive(notice(1)); await vi.advanceTimersByTimeAsync(500); live.receive(notice(2));live.receive(notice(2));
  await vi.advanceTimersByTimeAsync(499); expect(a.refresh).not.toHaveBeenCalled(); await vi.advanceTimersByTimeAsync(1);
  expect(a.refresh).toHaveBeenCalledTimes(1); live.dismissFault(); live.receive(notice(2)); await vi.advanceTimersByTimeAsync(1000);
  expect(a.refresh).toHaveBeenCalledTimes(1); expect(live.getSnapshot().fault).toBeNull();
});
test('machine and event scopes match only pertinent queries, global queries always refresh',async()=>{
  const live=new LiveUpdates(1000), global=target(), machine=target(), event=target(); live.authenticated();
  live.register(global,{});live.register(machine,{machineId:2});live.register(event,{eventId:7});
  live.receive(notice(7,1));await vi.advanceTimersByTimeAsync(1000);
  expect(global.refresh).toHaveBeenCalledTimes(1);expect(machine.refresh).not.toHaveBeenCalled();expect(event.refresh).toHaveBeenCalledTimes(1);
});
test('notifications while REST is pending cause a subsequent query, never overlapping refreshes',async()=>{
  const live=new LiveUpdates(1000), a=target(), wait=deferred<void>();
  a.refresh.mockReturnValueOnce(wait.promise); live.register(a,{});live.authenticated();await settle();
  live.receive(notice(1));live.receive(notice(2));await vi.advanceTimersByTimeAsync(1000);
  expect(a.refresh).toHaveBeenCalledTimes(1);expect(live.getSnapshot().status).toBe('syncing');
  wait.resolve();await settle();await vi.advanceTimersByTimeAsync(1000);expect(a.refresh).toHaveBeenCalledTimes(2);
  expect(live.getSnapshot().status).toBe('ready');
});
test('an ongoing acknowledgement defers refresh until the mutation finishes',async()=>{
  const live=new LiveUpdates(1000), a=target();a.change('busy');live.register(a,{});live.authenticated();
  live.receive(notice(1));await vi.advanceTimersByTimeAsync(5000);expect(a.refresh).not.toHaveBeenCalled();
  a.change('ready');await vi.advanceTimersByTimeAsync(1000);expect(a.refresh).toHaveBeenCalledTimes(1);
});
test('mutation starting between flush and microtask cannot be cancelled by an automatic GET',async()=>{
  const live=new LiveUpdates(1000), a=target();live.register(a,{});live.authenticated();a.change('busy');await settle();
  expect(a.refresh).not.toHaveBeenCalled();a.change('ready');await vi.advanceTimersByTimeAsync(1000);expect(a.refresh).toHaveBeenCalledTimes(1);
});
test('unregister and session reset prevent queued work and late continuations',async()=>{
  const live=new LiveUpdates(1000), a=target();const remove=live.register(a,{});live.authenticated();remove();await settle();expect(a.refresh).not.toHaveBeenCalled();
  live.register(a,{});live.receive(notice(1));live.reset();await vi.advanceTimersByTimeAsync(1000);
  expect(a.refresh).not.toHaveBeenCalled();expect(live.getSnapshot()).toEqual({status:'offline',fault:null});
});
test('one failed query does not prevent the others completing; retry clears the error',async()=>{
  const live=new LiveUpdates(1000), a=target(), b=target();a.refresh.mockRejectedValueOnce(new Error('private failure'));
  live.register(a,{});live.register(b,{});live.authenticated();await settle();
  expect(b.refresh).toHaveBeenCalledTimes(1);expect(live.getSnapshot().status).toBe('error');expect(JSON.stringify(live.getSnapshot())).not.toContain('private');
  live.retry();await settle();expect(live.getSnapshot().status).toBe('ready');
});
test('keeps only 500 recent unique UUIDs and resets them for a new session',()=>{
  const live=new LiveUpdates(1000);live.authenticated();for(let id=1;id<=501;id++)live.receive(notice(id));
  live.dismissFault();live.receive(notice(501));expect(live.getSnapshot().fault).toBeNull();live.receive(notice(1));expect(live.getSnapshot().fault?.event_id).toBe(1);
  live.reset();live.authenticated();live.receive(notice(501));expect(live.getSnapshot().fault?.event_id).toBe(501);
});
test('UUID inconsistency reconciles queries without trusting another fault; non-fault notices do not announce faults',async()=>{
  const live=new LiveUpdates(1000), a=target();live.authenticated();live.register(a,{machineId:9});
  live.receive(notice(1,1,'FAULT_RECOVERED'));live.receive({...notice(1),machine_id:2});await vi.advanceTimersByTimeAsync(1000);
  expect(a.refresh).toHaveBeenCalledTimes(1);expect(live.getSnapshot().fault).toBeNull();
});
test('older and out-of-order events still invalidate REST; they never imply a local operational status',async()=>{
  const live=new LiveUpdates(1000), a=target();live.authenticated();live.register(a,{});
  live.receive(notice(20,1,'FAULT_RECOVERED'));live.receive({...notice(10),timestamp:'2025-01-01T00:00:00Z'});await vi.advanceTimersByTimeAsync(1000);
  expect(a.refresh).toHaveBeenCalledTimes(1);expect(live.getSnapshot().fault?.event_id).toBe(10);
  expect(live.getSnapshot()).not.toHaveProperty('operational_status');
});
test('background refresh retains previous data and shows failure without fabricating empty data',async()=>{
  const load=vi.fn(async(_signal:AbortSignal)=>({count:7}));const resource=new Resource(load);await resource.refresh();
  const wait=deferred<{count:number}>();load.mockReturnValueOnce(wait.promise);const task=resource.refreshBackground();
  expect(resource.getSnapshot()).toEqual({status:'ready',data:{count:7},refreshing:true});wait.resolve({count:8});await task;
  load.mockRejectedValueOnce(new ApiError('network','Unavailable'));await resource.refreshBackground();
  expect(resource.getSnapshot()).toEqual({status:'ready',data:{count:8},refreshError:'Unavailable'});
});
test('late background response cannot overwrite a newer manual query or a cancelled resource',async()=>{
  const wait=deferred<number>(), load=vi.fn(async(_signal:AbortSignal)=>1), resource=new Resource(load);await resource.refresh();
  load.mockReturnValueOnce(wait.promise);const old=resource.refreshBackground();load.mockResolvedValueOnce(3);await resource.refresh();
  wait.resolve(2);await old;expect(resource.getSnapshot()).toEqual({status:'ready',data:3});
  const late=deferred<number>();load.mockReturnValueOnce(late.promise);const pending=resource.refreshBackground();resource.cancel();
  const snapshot=resource.getSnapshot();late.resolve(4);await pending;expect(resource.getSnapshot()).toBe(snapshot);
});
