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

// Smart Discovery: Fallback to the deployed Cloud Run backend if running in production
// or on the ai.studio domain, and no explicit local environment variables are set.
const isProduction = import.meta.env.MODE === 'production';
const isStudioPreview = typeof window !== 'undefined' && window.location.hostname.includes('ai.studio');

const productionBackendUrl = 'https://fixflow-backend-774675654592.asia-southeast1.run.app';
const productionWsUrl = 'wss://fixflow-backend-774675654592.asia-southeast1.run.app';

const useProductionFallback = isProduction || isStudioPreview;
const defaultApiFallback = useProductionFallback ? productionBackendUrl : 'http://localhost:8000';
const defaultWsFallback = useProductionFallback ? productionWsUrl : 'ws://localhost:8000';

const dataSourceMode: 'backend' | 'mock' =
  rawDataSourceMode === 'backend' || (useProductionFallback && !rawDataSourceMode) ? 'backend' : 'mock';

export const appConfig = {
  /** Base HTTP URL for the external Python + FastAPI backend. */
  apiBaseUrl: normalizeBaseUrl(rawApiBaseUrl, defaultApiFallback),
  /** Base WebSocket URL for Python FastAPI + ADK + Gemini Live sessions. */
  wsBaseUrl: normalizeBaseUrl(rawWsBaseUrl, defaultWsFallback),
  /** Indicates whether explicit backend environment variables were provided. */
  hasExplicitBackendUrl: rawApiBaseUrl.length > 0,
  /** Selects exactly one frontend data service implementation. */
  dataSourceMode,
} as const;
