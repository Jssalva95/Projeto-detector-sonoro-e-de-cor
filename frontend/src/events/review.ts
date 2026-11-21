import { ApiError } from '../api/errors';
import { mutationError } from '../equipment/mutation';
import type { EventDetail, EventsApi } from './api';

type Failure = { message: string; uncertain: boolean };
export type ReviewState = { status: 'loading' } | { status: 'error'; message: string }
  | { status: 'ready'; event: EventDetail; busy: boolean; failure: Failure | null; confirmed: boolean };
export const canAcknowledge = (role: string | undefined) => role === 'ADMIN' || role === 'OPERATOR';

/** Owns one selected occurrence. Ambiguous writes must be reconciled by GET. */
export class EventReview {
  private state: ReviewState = { status: 'loading' };
  private listeners = new Set<() => void>();
  private generation = 0;
  private abort: AbortController | null = null;
  constructor(private api: EventsApi, private id: number) {}
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private publish(state: ReviewState) { this.state = state; this.listeners.forEach(fn => fn()); }
  cancel = () => { ++this.generation; this.abort?.abort(); };
  refresh = async () => {
    if (this.state.status === 'ready' && this.state.busy) return;
    this.cancel(); const generation = this.generation;
    const abort = this.abort = new AbortController();
    this.publish({ status: 'loading' });
    try {
      const event = await this.api.detail(this.id, abort.signal);
      if (generation === this.generation) this.publish({ status: 'ready', event, busy: false, failure: null, confirmed: false });
    } catch (error) {
      if (generation === this.generation) this.publish({ status: 'error', message: error instanceof ApiError ? error.message : 'Não foi possível consultar o evento.' });
    }
  };
  acknowledge = async (role: string | undefined): Promise<boolean> => {
    const before = this.state;
    if (!canAcknowledge(role) || before.status !== 'ready' || before.busy || before.event.acknowledged || before.failure?.uncertain) return false;
    const generation = this.generation;
    this.publish({ ...before, busy: true, failure: null, confirmed: false });
    try {
      const event = await this.api.acknowledge(this.id);
      if (generation !== this.generation) return false;
      this.publish({ status: 'ready', event, busy: false, failure: null, confirmed: true });
      return true;
    } catch (error) {
      if (generation !== this.generation) return false;
      const failure = mutationError(error);
      if (failure.uncertain) failure.message = 'Resultado incerto: o reconhecimento pode ter sido registrado. Consulte o evento antes de tentar novamente.';
      else if (error instanceof ApiError && error.status === 409) failure.message = 'Conflito ao reconhecer. Consulte o evento para verificar seu estado atual.';
      this.publish({ ...before, busy: false, failure, confirmed: false });
      return false;
    }
  };
}
