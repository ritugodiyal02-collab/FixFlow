function normalizeBaseUrl(rawValue: string | undefined, fallback: string): string {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return fallback;
  }
  return trimmed.replace(/\/+$/, '');
}

const env = (import.meta as { env?: ImportMetaEnv }).env;
const rawApiBaseUrl = env?.VITE_API_BASE_URL?.trim() ?? '';
const rawWsBaseUrl = env?.VITE_WS_BASE_URL?.trim() ?? '';
const rawDataSourceMode = env?.VITE_DATA_SOURCE?.trim().toLowerCase();
const dataSourceMode: 'backend' | 'mock' =
  rawDataSourceMode === 'backend' ? 'backend' : 'mock';

export const appConfig = {
  /** Base HTTP URL for the external Python + FastAPI backend. */
  apiBaseUrl: normalizeBaseUrl(rawApiBaseUrl, 'http://localhost:8000'),
  /** Base WebSocket URL for Python FastAPI + ADK + Gemini Live sessions. */
  wsBaseUrl: normalizeBaseUrl(rawWsBaseUrl, 'ws://localhost:8000'),
  /** Indicates whether explicit backend environment variables were provided. */
  hasExplicitBackendUrl: rawApiBaseUrl.length > 0,
  /** Selects exactly one frontend data service implementation. */
  dataSourceMode,
} as const;
