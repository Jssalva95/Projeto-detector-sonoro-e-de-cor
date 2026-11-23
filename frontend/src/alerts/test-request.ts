import { ApiError } from '../api/errors';
import { record, count } from '../dashboard/contracts';
import { id } from '../equipment/contracts';
import { uuid, type TestAttempt } from './attempts';

export interface RequestMarker { recipientId: number; uuid: string; phase: 'uncertain' | 'rejected'; retryAt: number }
export interface RequestStore { read(): string | null; write(value: string): void; remove(): void }
export function requestStore(userId: number): RequestStore {
  // Non-secret operation reference only; never JWT, email, destination or message.
  const key = `machine-monitor-alert-request:${userId}`;
  return { read: () => sessionStorage.getItem(key), write: value => sessionStorage.setItem(key, value), remove: () => sessionStorage.removeItem(key) };
}
interface RequestState { marker: RequestMarker | null; busy: boolean; error: string | null; blocked: boolean; result: TestAttempt | null }
const storageError = 'Não foi possível preservar a referência do pedido nesta aba. Nenhum novo pedido será enviado. Verifique o histórico antes de corrigir o armazenamento do navegador.';
function decodeMarker(value: string): RequestMarker {
  const d = record(JSON.parse(value));
  if (d.phase !== 'uncertain' && d.phase !== 'rejected') throw new Error();
  return { recipientId: id(d.recipientId), uuid: uuid(d.uuid), phase: d.phase, retryAt: count(d.retryAt) };
}
/** Persist before POST. Reopening/F5 never sends; a replay always needs an explicit click. */
export class TestRequest {
  private state: RequestState = { marker: null, busy: false, error: null, blocked: false, result: null };
  private listeners = new Set<() => void>();
  constructor(private store: RequestStore, private create: (recipientId: number, uuid: string) => Promise<TestAttempt>,
    private random: () => string = () => crypto.randomUUID(), private now = Date.now) {
    try { const saved = store.read(); if (saved !== null) this.state.marker = decodeMarker(saved); }
    catch { this.state = { ...this.state, blocked: true, error: storageError }; }
  }
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private publish(change: Partial<RequestState>) { this.state = { ...this.state, ...change }; this.listeners.forEach(fn => fn()); }
  private persist(marker: RequestMarker | null) {
    try {
      if (marker) this.store.write(JSON.stringify(marker)); else this.store.remove();
      this.publish({ marker }); return true;
    } catch { this.publish({ blocked: true, error: storageError }); return false; }
  }
  cancelRejected = () => {
    if (!this.state.busy && this.state.marker?.phase === 'rejected' && this.persist(null)) this.publish({ error: null });
  };
  prepare = () => { if (!this.state.marker && !this.state.busy && !this.state.blocked) this.publish({ result: null, error: null }); };
  send = async (recipientId?: number) => {
    if (this.state.busy || this.state.blocked) return;
    try {
      const raw = this.store.read(), saved = raw === null ? null : decodeMarker(raw);
      if (saved?.uuid !== this.state.marker?.uuid) { this.publish({ marker: saved, error: 'A referência do pedido mudou. Confira o pedido atual antes de continuar.' }); return; }
    } catch { this.publish({ blocked: true, error: storageError }); return; }
    let marker = this.state.marker;
    if (marker && recipientId !== undefined && recipientId !== marker.recipientId) return;
    if (marker && this.now() < marker.retryAt) return;
    const previouslyUncertain = marker?.phase === 'uncertain';
    if (!marker) {
      if (recipientId === undefined) return;
      try { marker = { recipientId: id(recipientId), uuid: uuid(this.random()), phase: 'uncertain', retryAt: 0 }; }
      catch { this.publish({ error: 'Não foi possível gerar a referência segura do pedido.' }); return; }
    }
    marker = { ...marker, phase: 'uncertain' };
    // After reload, an in-flight request must always be treated as uncertain.
    if (!this.persist(marker)) return;
    this.publish({ busy: true, error: null, result: null });
    try {
      const result = await this.create(marker.recipientId, marker.uuid);
      // An older mounted instance must never remove a different new request's marker.
      const current = this.store.read();
      if (current !== null && decodeMarker(current).uuid === marker.uuid) this.persist(null);
      this.publish({ result });
    } catch (error) {
      // A response from a page already left cannot overwrite a newer operation.
      try { const current = this.store.read(); if (current === null || decodeMarker(current).uuid !== marker.uuid) return; }
      catch { this.publish({ blocked: true, error: storageError }); return; }
      const definitive = error instanceof ApiError && error.kind === 'http' && [400,401,403,404,409,422,429].includes(error.status ?? 0);
      const delay = error instanceof ApiError ? error.retryAfterSeconds : undefined;
      const retryAt = delay !== undefined ? Math.min(Number.MAX_SAFE_INTEGER, this.now() + delay * 1000) : marker.retryAt;
      const next: RequestMarker = { ...marker, phase: definitive && !previouslyUncertain ? 'rejected' : 'uncertain', retryAt };
      if (this.persist(next)) {
        const detail = error instanceof ApiError && error.status === 409 ? 'Pedido recusado: destinatário/canal inelegível, teste pendente ou conflito de referência.'
          : error instanceof ApiError ? error.message : 'Não foi possível confirmar o pedido.';
        this.publish({ error: next.phase === 'uncertain' ? `${detail} Preserve esta referência e retome o pedido original; não crie outro teste para substituí-lo.` : detail });
      }
    } finally { this.publish({ busy: false }); }
  };
}
