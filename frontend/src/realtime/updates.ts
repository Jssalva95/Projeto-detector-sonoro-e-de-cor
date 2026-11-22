import type { EventNotice } from './protocol';

export interface UpdateTarget {
  refresh(): Promise<void>;
  status(): 'loading' | 'ready' | 'error' | 'busy';
  subscribe(fn: () => void): () => void;
}
export interface UpdateScope { machineId?: number; eventId?: number }
interface Entry { target: UpdateTarget; scope: UpdateScope; pending: boolean; running: boolean; failed: boolean; unsubscribe: () => void }
export interface UpdatesState {
  status: 'offline' | 'idle' | 'syncing' | 'ready' | 'error';
  fault: EventNotice | null;
}
const RECENT_UUID_LIMIT = 500; // Approved in the stage 8.5 proposal; bounded per session/tab.

/** Notifications invalidate REST queries, never mutate domain data or counters. */
export class LiveUpdates {
  private state: UpdatesState = { status: 'offline', fault: null };
  private connected = false;
  private entries = new Set<Entry>();
  private seen = new Map<string, string>();
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  constructor(private intervalMs: number) {}
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private publish(fault = this.state.fault) {
    const entries = [...this.entries];
    const status = !this.connected ? 'offline' : !entries.length ? 'idle'
      : entries.some(e => e.pending || e.running || e.target.status() === 'loading' || e.target.status() === 'busy') ? 'syncing'
      : entries.some(e => e.failed || e.target.status() === 'error') ? 'error' : 'ready';
    if (status === this.state.status && fault === this.state.fault) return;
    this.state = { status, fault }; this.listeners.forEach(fn => fn());
  }
  register(target: UpdateTarget, scope: UpdateScope) {
    const entry: Entry = { target, scope, pending: false, running: false, failed: false, unsubscribe: () => {} };
    this.entries.add(entry);
    // New views already issue their initial REST query; observe it without duplicating it.
    entry.unsubscribe = target.subscribe(() => {
      this.publish();
      if (entry.pending && !entry.running) this.schedule();
    });
    this.publish();
    return () => { entry.unsubscribe(); this.entries.delete(entry); this.publish(); };
  }
  authenticated = () => {
    this.connected = true;
    for (const entry of this.entries) entry.pending = true;
    this.publish(); this.flush();
  };
  disconnected = () => {
    this.connected = false;
    if (this.timer !== null) clearTimeout(this.timer); this.timer = null;
    this.publish();
  };
  reset = () => {
    ++this.generation; this.disconnected(); this.seen.clear();
    for (const entry of this.entries) { entry.pending = false; entry.running = false; }
    this.publish(null);
  };
  dismissFault = () => this.publish(null);
  receive = (notice: EventNotice) => {
    if (!this.connected) return;
    const uuid = notice.uuid.toLowerCase();
    const fingerprint = JSON.stringify([notice.event_id, notice.machine_id, notice.type, notice.timestamp, notice.severity]);
    const previous = this.seen.get(uuid);
    if (previous === fingerprint) return;
    // An inconsistent repeated UUID cannot establish a new fault. Reconcile via REST.
    if (previous === undefined) {
      this.seen.set(uuid, fingerprint);
      if (this.seen.size > RECENT_UUID_LIMIT) this.seen.delete(this.seen.keys().next().value!);
    }
    for (const entry of this.entries) {
      if (previous !== undefined || ((entry.scope.machineId === undefined || entry.scope.machineId === notice.machine_id)
        && (entry.scope.eventId === undefined || entry.scope.eventId === notice.event_id))) entry.pending = true;
    }
    this.publish(previous === undefined && notice.type === 'FAULT_CONFIRMED' ? notice : this.state.fault);
    this.schedule();
  };
  retry = () => { if (this.connected) { for (const e of this.entries) e.pending = true; this.publish(); this.flush(); } };
  private schedule() {
    if (!this.connected || this.timer !== null) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, this.intervalMs);
  }
  private flush() {
    if (!this.connected) return;
    for (const entry of this.entries) {
      if (!entry.pending || entry.running || entry.target.status() === 'busy') continue;
      entry.pending = false; entry.running = true; entry.failed = false;
      const generation = this.generation;
      // Calls may fail independently; targets expose their own sanitized error state.
      void Promise.resolve().then(() => {
        if (generation === this.generation && this.entries.has(entry)) {
          if (entry.target.status() === 'busy') { entry.pending = true; return; }
          return entry.target.refresh();
        }
      }).catch(() => { if (generation === this.generation && this.entries.has(entry)) entry.failed = true; }).finally(() => {
        if (generation !== this.generation || !this.entries.has(entry)) return;
        entry.running = false; this.publish();
        if (entry.pending) this.schedule();
      });
    }
    this.publish();
  }
}
