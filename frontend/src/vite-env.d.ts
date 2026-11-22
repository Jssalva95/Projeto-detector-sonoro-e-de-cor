/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL: string;
  readonly VITE_WS_URL: string;
  readonly VITE_WS_CONNECT_TIMEOUT_SECONDS: string;
  readonly VITE_WS_RECONNECT_DELAY_SECONDS: string;
  readonly VITE_WS_MAX_RECONNECT_ATTEMPTS: string;
  readonly VITE_WS_REFRESH_INTERVAL_MS: string;
}
