import { appConfig } from '@/src/config/env';

export interface ApiErrorPayload {
  code?: string;
  message?: string;
  details?: unknown;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, status: number, code = 'API_ERROR', details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type AuthTokenProvider = () => Promise<string | null> | string | null;

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  query?: Record<string, string | number | boolean | undefined>;
}

/**
 * Centralized HTTP & WebSocket client configured for the external Python + FastAPI + ADK backend.
 * Phase 1 keeps this cleanly isolated from the mock data layer so backend integration requires
 * zero UI component rewrites.
 */
class ApiClient {
  private tokenProvider: AuthTokenProvider | null = null;

  public setAuthTokenProvider(provider: AuthTokenProvider | null): void {
    this.tokenProvider = provider;
  }

  public getBaseUrl(): string {
    const url = appConfig.apiBaseUrl;
    console.debug(`[FixFlow API] Using Base URL: ${url}`);
    return url;
  }

  public getWebSocketBaseUrl(): string {
    return appConfig.wsBaseUrl;
  }

  public buildUrl(
    path: string,
    query?: Record<string, string | number | boolean | undefined>,
  ): string {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const url = new URL(`${this.getBaseUrl()}${normalizedPath}`);

    if (query) {
      Object.entries(query).forEach(([key, value]) => {
        if (value !== undefined) {
          url.searchParams.set(key, String(value));
        }
      });
    }

    return url.toString();
  }

  public buildWebSocketUrl(
    path: string,
    query?: Record<string, string | number | boolean | undefined>,
  ): string {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const url = new URL(`${this.getWebSocketBaseUrl()}${normalizedPath}`);

    if (query) {
      Object.entries(query).forEach(([key, value]) => {
        if (value !== undefined) {
          url.searchParams.set(key, String(value));
        }
      });
    }

    return url.toString();
  }

  public async request<TResponse>(
    path: string,
    options: ApiRequestOptions = {},
  ): Promise<TResponse> {
    const { method = 'GET', body, headers = {}, signal, query } = options;

    const requestHeaders: Record<string, string> = {
      Accept: 'application/json',
      ...headers,
    };

    if (body !== undefined) {
      requestHeaders['Content-Type'] = 'application/json';
    }

    if (this.tokenProvider) {
      const token = await this.tokenProvider();
      if (token) {
        requestHeaders['Authorization'] = `Bearer ${token}`;
      }
    }

    let response: Response;
    try {
      response = await fetch(this.buildUrl(path, query), {
        method,
        headers: requestHeaders,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new ApiError('Request was cancelled.', 0, 'REQUEST_ABORTED');
      }
      throw new ApiError(
        'Unable to reach the FixFlow backend API. Verify VITE_API_BASE_URL and server availability.',
        0,
        'NETWORK_ERROR',
        error,
      );
    }

    const contentType = response.headers.get('content-type') ?? '';
    const isJson = contentType.includes('application/json');
    const parsedBody = isJson ? ((await response.json()) as unknown) : await response.text();

    if (!response.ok) {
      const payload = (typeof parsedBody === 'object' && parsedBody !== null
        ? parsedBody
        : {}) as ApiErrorPayload;

      throw new ApiError(
        payload.message ?? `Request failed with status ${response.status}`,
        response.status,
        payload.code ?? `HTTP_${response.status}`,
        payload.details ?? parsedBody,
      );
    }

    return parsedBody as TResponse;
  }

  public get<TResponse>(
    path: string,
    options?: Omit<ApiRequestOptions, 'method' | 'body'>,
  ): Promise<TResponse> {
    return this.request<TResponse>(path, { ...options, method: 'GET' });
  }

  public post<TResponse>(
    path: string,
    body?: unknown,
    options?: Omit<ApiRequestOptions, 'method' | 'body'>,
  ): Promise<TResponse> {
    return this.request<TResponse>(path, { ...options, method: 'POST', body });
  }

  public patch<TResponse>(
    path: string,
    body?: unknown,
    options?: Omit<ApiRequestOptions, 'method' | 'body'>,
  ): Promise<TResponse> {
    return this.request<TResponse>(path, { ...options, method: 'PATCH', body });
  }
}

export const apiClient = new ApiClient();
