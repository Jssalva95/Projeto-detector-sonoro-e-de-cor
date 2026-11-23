import { expect, test, vi } from 'vitest';
import { ApiError } from '../api/errors';
import { createApiClient } from '../api/client';
import { SessionController } from '../auth/session';
import { TestRequest, type RequestStore } from './test-request';
import { attemptLabel, decodeAlert, decodeTest, decodeAttemptPage, optionalId, attemptsApi, type TestAttempt } from './attempts';

const uid = '00000000-0000-4000-8000-000000000001', second = '00000000-0000-4000-8000-000000000002';
const time = '2026-11-22T16:00:00Z';
const attempt: TestAttempt = { id: 3, uuid: uid, requested_by: 1, recipient_id: 2, channel: 'EMAIL', status: 'PENDING', created_at: time, attempt_started_at: null, sent_at: null, error_message: null };
function store(): RequestStore {
  let value: string | null = null;
  return { read: () => value, write: vi.fn((next: string) => { value = next; }), remove: vi.fn(() => { value = null; }) };
}
function pending<T>() { let resolve!: (value: T) => void, reject!: (value: unknown) => void; const promise = new Promise<T>((a,b) => { resolve=a;reject=b; });return {promise,resolve,reject}; }
const network = () => new ApiError('network','Falha de rede');
test('test reference is durable before POST and double clicks cannot send twice', async () => {
  const memory=store(), task=pending<TestAttempt>(), create=vi.fn(async () => {expect(JSON.parse(memory.read()!).uuid).toBe(uid);return task.promise;});
  const flow=new TestRequest(memory,create,()=>uid);const first=flow.send(2);await flow.send(2);expect(create).toHaveBeenCalledTimes(1);
  task.resolve(attempt);await first;expect(memory.read()).toBeNull();expect(flow.getSnapshot().result).toEqual(attempt);
});
test('F5 restores an uncertain operation without I/O and explicit recovery uses the same UUID', async () => {
  const memory=store(), create=vi.fn().mockRejectedValueOnce(network()).mockResolvedValueOnce(attempt);
  const first=new TestRequest(memory,create,()=>uid);await first.send(2);
  const restored=new TestRequest(memory,create,()=>second);expect(create).toHaveBeenCalledTimes(1);
  expect(restored.getSnapshot().marker?.uuid).toBe(uid);await restored.send(9);expect(create).toHaveBeenCalledTimes(1);
  restored.cancelRejected();expect(memory.read()).not.toBeNull();await restored.send();
  expect(create.mock.calls).toEqual([[2,uid],[2,uid]]);expect(memory.read()).toBeNull();
});
test('first definitive rejection can be closed; later rejection cannot erase earlier uncertainty', async () => {
  const memory=store(), create=vi.fn().mockRejectedValue(new ApiError('http','Conflict',409)), flow=new TestRequest(memory,create,()=>uid);
  await flow.send(2);expect(flow.getSnapshot().marker?.phase).toBe('rejected');flow.cancelRejected();expect(memory.read()).toBeNull();
  create.mockRejectedValueOnce(network());await flow.send(2);await flow.send();expect(flow.getSnapshot().marker?.phase).toBe('uncertain');
  flow.cancelRejected();expect(memory.read()).not.toBeNull();
});
test('429 deadline persists across reload and blocks early retry without changing UUID', async () => {
  let now=1000;const memory=store(), create=vi.fn().mockRejectedValueOnce(new ApiError('http','Aguarde',429,[],60)).mockResolvedValue(attempt);
  const flow=new TestRequest(memory,create,()=>uid,()=>now);await flow.send(2);
  const restored=new TestRequest(memory,create,()=>second,()=>now);expect(restored.getSnapshot().marker?.retryAt).toBe(61000);
  await restored.send();expect(create).toHaveBeenCalledTimes(1);now=61000;await restored.send();expect(create).toHaveBeenLastCalledWith(2,uid);
});
test.each(['read','write'] as const)('storage %s failure prevents a new POST', async operation => {
  const memory=store(), create=vi.fn();memory[operation]=() => {throw new Error('private storage error');};
  const flow=new TestRequest(memory,create,()=>uid);await flow.send(2);expect(create).not.toHaveBeenCalled();expect(flow.getSnapshot().blocked).toBe(true);
  expect(JSON.stringify(flow.getSnapshot())).not.toContain('private');
});
test('corrupt reference blocks sending rather than silently generating another UUID', async () => {
  const memory=store();memory.write('{broken');const create=vi.fn(), flow=new TestRequest(memory,create,()=>uid);await flow.send(2);expect(create).not.toHaveBeenCalled();
});
test('persisted marker contains only IDs, UUID, phase and deadline', async () => {
  const memory=store(), flow=new TestRequest(memory,async()=>{throw network();},()=>uid);await flow.send(2);
  expect(Object.keys(JSON.parse(memory.read()!)).sort()).toEqual(['phase','recipientId','retryAt','uuid']);
});
test('late failure of an abandoned controller cannot overwrite a newer marker', async () => {
  const memory=store(), task=pending<TestAttempt>(), old=new TestRequest(memory,()=>task.promise,()=>uid);const sending=old.send(2);
  const reopened=new TestRequest(memory,async()=>attempt,()=>uid);await reopened.send();
  const newer=new TestRequest(memory,async()=>{throw network();},()=>second);await newer.send(4);
  task.reject(network());await sending;expect(JSON.parse(memory.read()!).uuid).toBe(second);
});
test('a stale controller does not start a new operation over another pending reference', async () => {
  const memory=store(), create=vi.fn(), old=new TestRequest(memory,create,()=>uid);
  memory.write(JSON.stringify({recipientId:2,uuid:second,phase:'uncertain',retryAt:0}));await old.send(4);
  expect(create).not.toHaveBeenCalled();expect(old.getSnapshot().marker?.uuid).toBe(second);
});
test('invalid crypto result and storage removal failure cannot silently authorize another send', async () => {
  const memory=store(), create=vi.fn().mockResolvedValue(attempt), bad=new TestRequest(memory,create,()=> 'invalid');await bad.send(2);expect(create).not.toHaveBeenCalled();
  const flow=new TestRequest(memory,create,()=>uid);memory.remove=()=>{throw new Error();};await flow.send(2);
  expect(flow.getSnapshot().blocked).toBe(true);await flow.send(2);expect(create).toHaveBeenCalledTimes(1);
});
test('decoders separate real and test identity and drop extra private fields', () => {
  expect(decodeTest({...attempt,destination:'private',token:'private'})).toEqual(attempt);
  const real=decodeAlert({...attempt,event_id:9});expect(real.event_id).toBe(9);expect(real).not.toHaveProperty('uuid');
  expect(()=>decodeTest({...attempt,channel:'SMS'})).toThrow();expect(()=>decodeAlert(attempt)).toThrow();
});
test.each([{id:0},{recipient_id:9007199254740992},{uuid:'bad'},{requested_by:0},{status:'UNKNOWN'},{sent_at:'yesterday'},{attempt_started_at:false}])('rejects malformed attempts %j', changes => {
  expect(()=>decodeTest({...attempt,...changes})).toThrow();
});
test('unknown provider messages and prototype names are never rendered raw', () => {
  for(const error_message of ['private server response','constructor','__proto__']) expect(decodeTest({...attempt,error_message}).error_message).toBe('delivery_unconfirmed');
  expect(decodeTest({...attempt,error_message:'email_auth_rejected'}).error_message).toBe('email_auth_rejected');
});
test('pending started and provider acceptance are distinct from confirmed receipt', () => {
  expect(attemptLabel(attempt)).toBe('Aguardando processamento');
  expect(attemptLabel({...attempt,attempt_started_at:time})).toContain('não confirmado');
  expect(attemptLabel({...attempt,status:'SENT',sent_at:time})).toBe('Aceito pelo provedor');
});
test('page validation and filters preserve empty pages without fabricating totals', () => {
  expect(decodeAttemptPage({total:1,limit:50,offset:50,items:[]},'tests').total).toBe(1);
  expect(()=>decodeAttemptPage({total:2,limit:50,offset:0,items:[attempt,attempt]},'tests')).toThrow();
  expect(optionalId('')).toBeUndefined();expect(optionalId('2')).toBe(2);
  for(const value of ['-1','0','1.5','1e3','9007199254740992']) expect(()=>optionalId(value)).toThrow();
});
function apiFixture() {
  const fetcher=vi.fn<typeof fetch>().mockImplementation(async()=>new Response(JSON.stringify(attempt),{headers:{'Content-Type':'application/json'}}));
  const session=new SessionController({restore:async()=>({access_token:'isolated-access',token_type:'bearer',expires_in:60,user:{id:1,name:'Fixture',email:'fixture@example.invalid',role:'ADMIN',is_active:true}}),login:async()=>{throw new Error();},logout:async()=>{}},
    createApiClient('https://api.example.invalid',fetcher),{now:Date.now,exclusive:work=>work(),logoutPending:()=>false,setLogoutPending:()=>{},notify:()=>{}});
  return {fetcher,api:attemptsApi(session)};
}
test('test POST sends only UUID and validates returned requester, recipient and UUID', async () => {
  const {fetcher,api}=apiFixture();await api.createTest(2,uid,1);
  expect(fetcher.mock.calls[0][1]?.method).toBe('POST');expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({uuid:uid});
  await expect(api.createTest(3,uid,1)).rejects.toMatchObject({kind:'invalid_response'});
  await expect(api.createTest(2,uid,2)).rejects.toMatchObject({kind:'invalid_response'});
  await expect(api.createTest(2,second,1)).rejects.toMatchObject({kind:'invalid_response'});
});
test('tests filter whitelist excludes real-event fields; real alerts preserve every supported filter', async () => {
  const {fetcher,api}=apiFixture();fetcher.mockImplementation(async()=>new Response(JSON.stringify({total:0,limit:50,offset:0,items:[]}),{headers:{'Content-Type':'application/json'}}));
  const query={recipient_id:2,status:'FAILED' as const,offset:50,event_id:4,machine_id:5,channel:'EMAIL' as const};
  await api.list('tests',query,new AbortController().signal);await api.list('alerts',query,new AbortController().signal);
  expect(Object.fromEntries(new URL(String(fetcher.mock.calls[0][0])).searchParams)).toEqual({recipient_id:'2',status:'FAILED',offset:'50',limit:'50'});
  expect(new URL(String(fetcher.mock.calls[1][0])).searchParams.get('machine_id')).toBe('5');
  await expect(api.detail('tests',99,new AbortController().signal)).rejects.toMatchObject({kind:'invalid_response'});
});
