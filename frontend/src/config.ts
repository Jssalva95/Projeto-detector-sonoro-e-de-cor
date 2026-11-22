export interface PublicConfig {
  apiBaseUrl: string;
  websocketUrl: string;
}

export interface SocketConfig {
  connectTimeoutMs: number;
  reconnectDelayMs: number;
  maxReconnectAttempts: number;
}
export function readRefreshInterval(env: Record<string, unknown>): number {
  const value = env.VITE_WS_REFRESH_INTERVAL_MS;
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(n) || n <= 0 || n > 2_147_483_647) throw new Error('Configure VITE_WS_REFRESH_INTERVAL_MS como inteiro positivo válido.');
  return n;
}
export function readSocketConfig(env: Record<string, unknown>): SocketConfig {
  const positive = (key: string, scale: number) => {
    const value = env[key];
    const number = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;
    if (!Number.isFinite(number) || number <= 0 || !Number.isSafeInteger(number * scale) || number * scale > 2_147_483_647) {
      throw new Error(`Configure ${key} com um valor positivo válido, sem exceder o limite do temporizador.`);
    }
    return number * scale;
  };
  return {
    connectTimeoutMs: positive('VITE_WS_CONNECT_TIMEOUT_SECONDS', 1000),
    reconnectDelayMs: positive('VITE_WS_RECONNECT_DELAY_SECONDS', 1000),
    maxReconnectAttempts: positive('VITE_WS_MAX_RECONNECT_ATTEMPTS', 1),
  };
}

export function readPublicConfig(env: Record<string, unknown>): PublicConfig {
  try {
    const apiValue = env.VITE_API_BASE_URL;
    const wsValue = env.VITE_WS_URL;
    if (typeof apiValue !== "string" || typeof wsValue !== "string"
      || /[\s*]/.test(apiValue + wsValue)) throw new Error();
    const api = new URL(apiValue);
    const ws = new URL(wsValue);
    if (!["http:", "https:"].includes(api.protocol) || api.pathname !== "/"
      || api.username || api.password || api.search || api.hash
      || api.port === "0"
      || !["ws:", "wss:"].includes(ws.protocol) || ws.pathname !== "/api/v1/ws/events"
      || ws.username || ws.password || ws.search || ws.hash
      || api.host !== ws.host || (api.protocol === "https:") !== (ws.protocol === "wss:")) {
      throw new Error();
    }
    return { apiBaseUrl: api.origin, websocketUrl: ws.href };
  } catch {
    throw new Error("Configure VITE_API_BASE_URL e VITE_WS_URL com URLs públicas válidas do backend.");
  }
}
