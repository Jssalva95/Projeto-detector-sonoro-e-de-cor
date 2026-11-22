import type { SessionController } from '../auth/session';
import type { SocketConfig } from '../config';
import { decodeSocketMessage } from './protocol';
import type { LiveUpdates } from './updates';

export type EventSocket = Pick<WebSocket, 'readyState' | 'send' | 'close' | 'onopen' | 'onmessage' | 'onerror' | 'onclose'>;
export interface ConnectionState {
  status: 'idle' | 'connecting' | 'authenticating' | 'authenticated' | 'verifying-session' | 'interrupted' | 'error';
  message: string;
  attempts: number;
}
type Session = Pick<SessionController, 'getSnapshot' | 'subscribe' | 'restore' | 'authenticateSocket'>;
const idle: ConnectionState = { status: 'idle', message: 'Conexão de eventos inativa.', attempts: 0 };

/** One transport per tab, independent of routes; all continuations are generation-bound. */
export class EventsConnection {
  private state = idle;
  private listeners = new Set<() => void>();
  private unsubscribe: (() => void) | null = null;
  private identity: string | null = null;
  private socket: EventSocket | null = null;
  private abort: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private attempts = 0;
  constructor(private session: Session, private url: string, private config: SocketConfig,
    private create: (url: string) => EventSocket = url => new WebSocket(url), readonly updates?: LiveUpdates) {}
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private publish(status: ConnectionState['status'], message: string) {
    this.state = { status, message, attempts: this.attempts }; this.listeners.forEach(fn => fn());
  }
  private clearTimer() { if (this.timer !== null) clearTimeout(this.timer); this.timer = null; }
  private release() {
    this.updates?.disconnected();
    ++this.generation; this.clearTimer(); this.abort?.abort(); this.abort = null;
    const socket = this.socket; this.socket = null;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      // Browser close may throw during transport teardown; callbacks are already detached.
      try { socket.close(); } catch { /* No retry or raw transport error. */ }
    }
  }
  start = () => {
    if (this.unsubscribe) return;
    this.unsubscribe = this.session.subscribe(this.sessionChanged); this.sessionChanged();
  };
  stop = () => {
    this.updates?.reset();
    this.unsubscribe?.(); this.unsubscribe = null; this.identity = null;
    this.release(); this.attempts = 0; this.publish('idle', idle.message);
  };
  private sessionChanged = () => {
    const s = this.session.getSnapshot();
    const identity = s.status === 'authenticated' && s.user ? `${s.user.id}:${s.user.role}` : null;
    if (identity === this.identity) return;
    this.updates?.reset();
    this.release(); this.identity = identity; this.attempts = 0;
    if (identity) this.connect(); else this.publish('idle', idle.message);
  };
  retry = () => {
    if (!this.unsubscribe || !this.identity || !['interrupted', 'error'].includes(this.state.status)) return;
    this.release(); this.attempts = 0; this.connect(true);
  };
  private active(generation: number) { return generation === this.generation && this.unsubscribe !== null && this.identity !== null; }
  private fail(message: string, fatal = false, revalidate = false) {
    this.release();
    if (!this.identity || !this.unsubscribe) return;
    if (fatal || this.attempts >= this.config.maxReconnectAttempts) {
      this.publish('error', fatal ? message : 'Limite de reconexões atingido. Tente reconectar manualmente.'); return;
    }
    this.publish('interrupted', message);
    const generation = this.generation;
    this.timer = setTimeout(() => {
      if (!this.active(generation)) return;
      this.timer = null; ++this.attempts; this.connect(revalidate);
    }, this.config.reconnectDelayMs);
  }
  private connect(revalidate = false) {
    this.release();
    const generation = this.generation;
    this.abort = new AbortController();
    // One bounded deadline covers REST revalidation, opening and initial authentication.
    this.timer = setTimeout(() => {
      if (this.active(generation)) this.fail('A conexão de eventos não respondeu no prazo. Nova tentativa agendada.', false, revalidate);
    }, this.config.connectTimeoutMs);
    if (revalidate) {
      this.publish('verifying-session', 'Verificando sessão para reconectar.');
      void this.session.restore().then(() => {
        if (this.active(generation)) this.open(generation);
      }).catch(() => { if (this.active(generation)) this.fail('Não foi possível verificar a sessão.', false, true); });
    } else this.open(generation);
  }
  private open(generation: number) {
    if (!this.active(generation)) return;
    this.publish('connecting', 'Conectando ao canal de eventos.');
    let socket: EventSocket;
    try { socket = this.create(this.url); } catch { this.fail('Não foi possível abrir a conexão.'); return; }
    this.socket = socket;
    let authenticated = false;
    socket.onopen = () => {
      if (!this.active(generation)) return;
      this.publish('authenticating', 'Autenticando o canal de eventos.');
      void this.session.authenticateSocket(socket, this.abort!.signal).catch(() => {
        if (this.active(generation)) this.fail('Não foi possível autenticar a conexão.', false, true);
      });
    };
    socket.onmessage = message => {
      if (!this.active(generation)) return;
      try {
        const data = decodeSocketMessage(message.data);
        if (!authenticated) {
          if (data.type !== 'authenticated' || this.state.status !== 'authenticating') throw new Error();
          authenticated = true; this.clearTimer();
          const expiresAt = Date.parse(data.expires_at);
          const expire = () => {
            if (!this.active(generation)) return;
            const remaining = expiresAt - Date.now();
            if (remaining <= 0) this.fail('A autenticação do canal expirou. A sessão será verificada.', false, true);
            else this.timer = setTimeout(expire, Math.min(remaining, 2_147_483_647));
          };
          this.publish('authenticated', 'Canal de eventos autenticado.');
          expire();
          if (this.active(generation)) this.updates?.authenticated();
        } else if (data.type === 'authenticated') throw new Error();
        else this.updates?.receive(data);
      } catch { this.fail('Resposta incompatível no canal de eventos. Reconexão automática interrompida.', true); }
    };
    // Browsers intentionally hide handshake HTTP status. Do not guess 403 from a generic error.
    socket.onerror = () => { if (this.active(generation)) this.fail('Falha de transporte. Verifique a rede e a configuração de origem.'); };
    socket.onclose = event => {
      if (!this.active(generation)) return;
      if (event.code === 4401) this.fail('A autenticação do canal expirou ou foi recusada. A sessão será verificada.', false, true);
      else if ([4403, 1002, 1003, 1007, 1008, 1009].includes(event.code)) this.fail(
        event.code === 4403 ? 'Acesso ao canal de eventos recusado.' : 'O canal recusou o protocolo. Confira a configuração.', true);
      else this.fail(event.code === 1013 ? 'Canal interrompido por excesso de mensagens. Nova tentativa agendada.' : 'Conexão de eventos interrompida. Nova tentativa agendada.');
    };
  }
}
